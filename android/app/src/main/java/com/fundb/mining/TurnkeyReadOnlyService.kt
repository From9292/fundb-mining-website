package com.fundb.mining

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/** Read-only Turnkey treasury verification using the active FundB Appwrite session. */
internal object TurnkeyReadOnlyService {
    private const val ENDPOINT = "https://fundbturnkeystaging.luckyutu9.workers.dev/turnkey/treasury-verify"
    private const val REQUEST_BODY = """{"check":"fundb-staging-turnkey-readonly"}"""
    private const val EXPECTED_TREASURY = "0x240D07198881c09Ec938680fDE83eC74B8853B2c"
    private const val MAX_RESPONSE_BYTES = 8 * 1024

    fun verifyTreasury(appwriteJwt: String): String {
        require(appwriteJwt.length in 20..4096) { "A valid FundB sign-in session is required" }
        val connection = (URL(ENDPOINT).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 10_000
            readTimeout = 25_000
            instanceFollowRedirects = false
            doOutput = true
            setRequestProperty("Authorization", "Bearer $appwriteJwt")
            setRequestProperty("Origin", "https://fundb-secure-mining-staging.fundb-mining-website.pages.dev")
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Cache-Control", "no-store")
        }
        return try {
            val requestBytes = REQUEST_BODY.toByteArray(Charsets.UTF_8)
            try { connection.outputStream.use { it.write(requestBytes) } }
            finally { requestBytes.fill(0) }

            val status = connection.responseCode
            if (status !in 200..299) {
                throw IllegalStateException(
                    if (status == 401) "FundB sign-in session is invalid or expired"
                    else if (status == 403) "Staging origin verification was rejected"
                    else "Turnkey treasury verification failed (HTTP $status)"
                )
            }
            val responseBytes = connection.inputStream.use { input ->
                val output = ByteArrayOutputStream()
                val buffer = ByteArray(1024)
                try {
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        if (output.size() + count > MAX_RESPONSE_BYTES) {
                            throw IllegalStateException("Turnkey response is too large")
                        }
                        output.write(buffer, 0, count)
                    }
                    output.toByteArray()
                } finally { buffer.fill(0) }
            }
            try {
                val response = JSONObject(responseBytes.toString(Charsets.UTF_8))
                check(response.optBoolean("ok") && response.optBoolean("authenticated") &&
                    response.optBoolean("readOnly") && !response.optBoolean("payoutsEnabled", true)) {
                    response.optString("error").ifBlank { "Turnkey read-only verification was not confirmed" }
                }
                if (response.optBoolean("treasuryVerified")) {
                    val wallet = response.optJSONObject("wallet")
                    check(wallet?.optString("address").equals(EXPECTED_TREASURY, ignoreCase = true)) {
                        "Turnkey returned a different treasury address; verification rejected"
                    }
                    check(response.optString("network") == "BSC testnet (chain 97)") {
                        "Turnkey treasury network did not match BSC testnet"
                    }
                    "VERIFIED · FundB testnet treasury address and chain 97 match. Signing and payouts remain disabled."
                } else {
                    "Authenticated · read-only · treasury address not found in queried Turnkey wallets. Payouts remain disabled."
                }
            } finally { responseBytes.fill(0) }
        } finally { connection.disconnect() }
    }
}