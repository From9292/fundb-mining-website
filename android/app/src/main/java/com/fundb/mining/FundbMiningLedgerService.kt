package com.fundb.mining

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.math.BigDecimal
import java.math.RoundingMode
import java.net.HttpURLConnection
import java.net.URL

/**
 * Reads the signed-in user's mining status through the existing FundB Rewards
 * Appwrite Function. The server derives the account identity from the JWT.
 * This client never reads arbitrary user IDs and never sends a write action.
 */
// Staging verification: authenticated ledger balance parsing remains read-only; session review never mutates Appwrite rows.
internal object FundbMiningLedgerService {
    private const val ENDPOINT =
        "https://nyc.cloud.appwrite.io/v1/functions/FundBRewardsAPI/executions"
    private const val PROJECT_ID = "6aedc1580001af2161b0"
    private const val STAGING_ORIGIN =
        "https://fundb-secure-mining-staging.fundb-mining-website.pages.dev"
    private const val MAX_RESPONSE_BYTES = 16 * 1024

    data class Snapshot(
        val balance: String,
        val consecutiveDays: Int,
        val sessionSummary: String,
        val sessionVerified: Boolean = true
    )

    fun read(appwriteJwt: String): Snapshot {
        require(appwriteJwt.length in 20..4096) {
            "A valid FundB sign-in session is required."
        }

        val action = JSONObject()
            .put("action", "miningStatus")
            .put("clientOrigin", STAGING_ORIGIN)
        val requestBody = JSONObject()
            .put("body", action.toString())
            .put("async", false)
            .put("path", "/")
            .put("method", "POST")

        val connection = (URL(ENDPOINT).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 12_000
            readTimeout = 18_000
            instanceFollowRedirects = false
            doOutput = true
            setRequestProperty("X-Appwrite-Project", PROJECT_ID)
            setRequestProperty("X-Appwrite-JWT", appwriteJwt)
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Cache-Control", "no-store")
        }

        return try {
            val bytes = requestBody.toString().toByteArray(Charsets.UTF_8)
            try {
                connection.outputStream.use { it.write(bytes) }
            } finally {
                bytes.fill(0)
            }

            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream
                else connection.errorStream
            val responseBytes = stream?.use { input ->
                val output = ByteArrayOutputStream()
                val buffer = ByteArray(2048)
                try {
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        if (output.size() + count > MAX_RESPONSE_BYTES) {
                            throw IllegalStateException("FundB mining response is too large.")
                        }
                        output.write(buffer, 0, count)
                    }
                    output.toByteArray()
                } finally {
                    buffer.fill(0)
                }
            } ?: ByteArray(0)

            try {
                if (status !in 200..299) {
                    throw IllegalStateException(
                        if (status == 401 || status == 403)
                            "Your FundB sign-in session is not authorized. Return to FundB, sign in, and reopen the wallet."
                        else "FundB could not read the mining ledger (HTTP $status). No balance was changed."
                    )
                }
                val execution = JSONObject(responseBytes.toString(Charsets.UTF_8))
                val functionStatus = execution.optInt("responseStatusCode", 0)
                val rawBody = execution.optString("responseBody")
                require(rawBody.isNotBlank() && rawBody.length <= MAX_RESPONSE_BYTES) {
                    "FundB returned an empty or oversized mining response."
                }
                val data = JSONObject(rawBody)

                // A duplicate live-session guard must pause session actions, but it
                // must not hide a single, authenticated ledger balance. The existing
                // API includes owner-scoped diagnostics for this exact 409 case.
                // Surface only the balance from one identified ledger; never infer
                // a session, claimability, or reward from duplicate session rows.
                if (functionStatus == 409 &&
                    data.optString("code") == "DUPLICATE_ACTIVE_SESSIONS") {
                    val diagnostics = data.optJSONObject("diagnostics")
                    val ledgerId = diagnostics?.optString("ledgerId").orEmpty()
                    val ledgerFound = diagnostics?.optBoolean("ledgerFound", false) == true
                    val activeCount = diagnostics?.optInt("activeSessionCount", 0) ?: 0
                    val rawLedgerBalance = diagnostics?.opt("ledgerBalance")
                    val verifiedBalance = when (rawLedgerBalance) {
                        is Number -> BigDecimal(rawLedgerBalance.toString())
                        is String -> runCatching { BigDecimal(rawLedgerBalance) }.getOrNull()
                        else -> null
                    }?.setScale(6, RoundingMode.DOWN)
                    if (ledgerFound && ledgerId.isNotBlank() && activeCount > 1 &&
                        verifiedBalance != null && verifiedBalance.signum() >= 0) {
                        return Snapshot(
                            balance = verifiedBalance.toPlainString(),
                            consecutiveDays = (diagnostics?.optInt("consecutiveDays", 0) ?: 0).coerceAtLeast(0),
                            sessionSummary = "Session status requires review · duplicate active sessions detected",
                            sessionVerified = false
                        )
                    }
                }

                if (functionStatus !in 200..299) {
                    val safeMessage = data.optString("message").takeIf { it.isNotBlank() }
                    throw IllegalStateException(
                        (safeMessage ?: "The authenticated FundB mining service did not return a successful status.") +
                            " No balance or mining record was changed."
                    )
                }
                check(data.optBoolean("ok")) {
                    "FundB could not verify the mining ledger for this signed-in account."
                }
                val rawBalance = data.opt("balance")
                val balance = when (rawBalance) {
                    is Number -> BigDecimal(rawBalance.toString()).setScale(6, RoundingMode.DOWN).toPlainString()
                    is String -> BigDecimal(rawBalance).setScale(6, RoundingMode.DOWN).toPlainString()
                    else -> throw IllegalStateException("FundB returned an invalid mining balance.")
                }
                check(balance.toBigDecimal().signum() >= 0) {
                    "FundB returned an invalid negative mining balance."
                }
                val session = data.optJSONObject("session")
                val sessionSummary = when {
                    session == null -> "No active 24-hour mining session"
                    session.optBoolean("claimable") -> "24-hour session complete · claim status available"
                    else -> "24-hour mining session active"
                }
                Snapshot(
                    balance = balance,
                    consecutiveDays = data.optInt("consecutiveDays", 0).coerceAtLeast(0),
                    sessionSummary = sessionSummary
                )
            } finally {
                responseBytes.fill(0)
            }
        } finally {
            connection.disconnect()
        }
    }
}
