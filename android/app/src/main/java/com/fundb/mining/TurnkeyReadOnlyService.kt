package com.fundb.mining

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/** Read-only verification of the designated SafePal allocation wallet on BSC Testnet. */
internal object TurnkeyReadOnlyService {
    private const val ENDPOINT = "https://fundbturnkeystaging.luckyutu9.workers.dev/__allocation-wallet-check"
    private const val EXPECTED_ALLOCATION = FundBWalletRoles.SAFEPAL_ALLOCATION_PAYOUT
    private const val MAX_RESPONSE_BYTES = 16 * 1024

    fun verifyAllocationWallet(): String {
        val connection = (URL(ENDPOINT).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 10_000
            readTimeout = 25_000
            instanceFollowRedirects = false
            setRequestProperty("Origin", "https://fundb-secure-mining-staging.fundb-mining-website.pages.dev")
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Cache-Control", "no-store")
        }
        return try {
            val status = connection.responseCode
            if (status !in 200..299) {
                throw IllegalStateException("SafePal allocation verification failed (HTTP $status)")
            }
            val responseBytes = connection.inputStream.use { input ->
                val output = ByteArrayOutputStream()
                val buffer = ByteArray(1024)
                try {
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        if (output.size() + count > MAX_RESPONSE_BYTES) {
                            throw IllegalStateException("Allocation verification response is too large")
                        }
                        output.write(buffer, 0, count)
                    }
                    output.toByteArray()
                } finally { buffer.fill(0) }
            }
            try {
                val response = JSONObject(responseBytes.toString(Charsets.UTF_8))
                check(response.optBoolean("ok") && response.optBoolean("readOnly")) {
                    response.optString("error").ifBlank { "Read-only allocation check was not confirmed" }
                }
                check(response.optString("network") == "BSC testnet (chain 97)") {
                    "Allocation wallet network did not match BSC Testnet"
                }
                check(!response.optBoolean("payoutsEnabled", true) &&
                    !response.optBoolean("signingEnabled", true)) {
                    "Turnkey verification must remain read-only; signing and payouts are disabled."
                }
                val checked = response.optJSONArray("checkedAddresses")
                val addressWasChecked = checked != null && (0 until checked.length()).any {
                    checked.optString(it).equals(EXPECTED_ALLOCATION, ignoreCase = true)
                }
                check(addressWasChecked) { "The designated SafePal allocation address was not checked" }

                val matched = response.optJSONArray("matchedAddresses")
                val isManaged = response.optBoolean("turnkeyManaged") && matched != null &&
                    (0 until matched.length()).any {
                        matched.optString(it).equals(EXPECTED_ALLOCATION, ignoreCase = true)
                    }
                if (isManaged) {
                    "VERIFIED · SafePal allocation address is present in Turnkey on BSC Testnet. Signing and payouts remain disabled pending a separate controlled transfer test."
                } else {
                    val balances = response.optJSONArray("balances")
                    var tokenBalance: String? = null
                    if (balances != null) {
                        for (index in 0 until balances.length()) {
                            val item = balances.optJSONObject(index) ?: continue
                            if (item.optString("address").equals(EXPECTED_ALLOCATION, ignoreCase = true)) {
                                tokenBalance = item.optString("tFUNDB").takeIf { it.isNotBlank() }
                                break
                            }
                        }
                    }
                    "NOT REGISTERED · SafePal allocation address checked on BSC Testnet" +
                        (tokenBalance?.let { " · on-chain balance $it tFUNDB" } ?: "") +
                        " · no signing or payouts enabled."
                }
            } finally { responseBytes.fill(0) }
        } finally { connection.disconnect() }
    }
}