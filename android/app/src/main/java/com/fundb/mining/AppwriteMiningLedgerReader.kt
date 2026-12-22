package com.fundb.mining

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.math.BigDecimal

/**
 * Authenticated, read-only mining ledger view for the native wallet.
 * The signed-in user's JWT is the only account selector; callers cannot supply
 * a user ID or wallet address. No ledger writes or token transfers are performed.
 */
internal object AppwriteMiningLedgerReader {
    private const val ENDPOINT = "https://nyc.cloud.appwrite.io/v1"
    private const val PROJECT_ID = "6aedc1580001af2161b0"
    private const val FUNCTION_ID = "FundBRewardsAPI"
    private const val STAGING_ORIGIN = "https://fundb-secure-mining-staging.fundb-mining-website.pages.dev"
    private const val MAX_RESPONSE_BYTES = 64 * 1024

    data class Snapshot(
        val balance: String,
        val consecutiveDays: Int,
        val sessionActive: Boolean,
        val remainingMs: Long,
        val claimable: Boolean
    )

    fun read(jwt: String): Snapshot {
        require(jwt.isNotBlank()) { "Sign in to FundB to view your mining rewards." }
        val connection = (URL("$ENDPOINT/functions/$FUNCTION_ID/executions").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 15_000
            readTimeout = 25_000
            doOutput = true
            setRequestProperty("X-Appwrite-Project", PROJECT_ID)
            setRequestProperty("X-Appwrite-JWT", jwt)
            setRequestProperty("Origin", STAGING_ORIGIN)
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Content-Type", "application/json")
        }
        try {
            val actionBody = JSONObject()
                .put("action", "miningStatus")
                .put("clientOrigin", STAGING_ORIGIN)
                .toString()
            val requestBody = JSONObject()
                .put("body", actionBody)
                .put("async", false)
                .put("path", "/")
                .put("method", "POST")
                .toString()
                .toByteArray(Charsets.UTF_8)
            connection.outputStream.use { it.write(requestBody) }
            requestBody.fill(0)

            val httpCode = connection.responseCode
            if (httpCode !in 200..299) {
                throw IllegalStateException(
                    if (httpCode == 401 || httpCode == 403)
                        "Your FundB sign-in session needs refreshing. Return to FundB and sign in again."
                    else "FundB could not verify your mining ledger (service HTTP $httpCode)."
                )
            }
            val raw = connection.inputStream.use { input ->
                val output = ByteArrayOutputStream()
                val buffer = ByteArray(4096)
                try {
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        if (output.size() + count > MAX_RESPONSE_BYTES) {
                            throw IllegalStateException("Mining service response is too large.")
                        }
                        output.write(buffer, 0, count)
                    }
                    output.toByteArray().toString(Charsets.UTF_8)
                } finally {
                    buffer.fill(0)
                }
            }
            val execution = JSONObject(raw)
            if (!execution.optString("status").equals("completed", ignoreCase = true)) {
                throw IllegalStateException("FundB has not completed the read-only mining check. Retry shortly.")
            }
            val responseCode = execution.optInt("responseStatusCode", 0)
            val responseText = execution.optString("responseBody")
            if (responseCode !in 200..299 || responseText.isBlank()) {
                throw IllegalStateException("FundB could not verify your mining ledger. No balance was changed.")
            }
            val data = JSONObject(responseText)
            if (!data.optBoolean("ok", false)) {
                throw IllegalStateException("FundB could not verify your mining ledger. No balance was changed.")
            }
            val amount = data.opt("balance")
            val balance = when (amount) {
                is Number -> BigDecimal(amount.toString()).setScale(2, java.math.RoundingMode.HALF_UP).toPlainString()
                is String -> BigDecimal(amount).setScale(2, java.math.RoundingMode.HALF_UP).toPlainString()
                else -> throw IllegalStateException("The mining service returned an invalid balance.")
            }
            val days = data.optInt("consecutiveDays", 0).coerceIn(0, 3650)
            val session = data.optJSONObject("session")
            val remaining = session?.optLong("remainingMs", 0L)?.coerceAtLeast(0L) ?: 0L
            return Snapshot(
                balance = balance,
                consecutiveDays = days,
                sessionActive = session != null && session.optString("status") == "active",
                remainingMs = remaining,
                claimable = session?.optBoolean("claimable", false) ?: false
            )
        } finally {
            connection.disconnect()
        }
    }
}
