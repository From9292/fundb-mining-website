package com.fundb.mining

import org.json.JSONObject
import java.math.BigDecimal
import java.math.BigInteger
import java.math.RoundingMode
import java.net.HttpURLConnection
import java.net.URL

/**
 * Read-only BNB Smart Chain testnet balance lookup.
 * The endpoint is fixed to BNB Chain's published testnet RPC; chain ID is
 * checked before every balance request. This class cannot sign or broadcast.
 */
internal object BscTestnetReadOnlyRpc {
    private const val RPC_URL = "https://bsc-testnet-dataseed.bnbchain.org"
    private const val EXPECTED_CHAIN_ID = "0x61"
    private const val TIMEOUT_MS = 8_000

    fun getTbnbBalance(address: String): String {
        require(address.matches(Regex("^0x[0-9a-fA-F]{40}$"))) { "Invalid public address" }
        val chainId = rpc("eth_chainId", "[]").optString("result").lowercase()
        check(chainId == EXPECTED_CHAIN_ID) { "RPC endpoint is not BNB Smart Chain Testnet (97)" }

        val params = JSONObject.quote(address)
        val result = rpc("eth_getBalance", "[$params, \"latest\"]")
        val hex = result.optString("result")
        require(hex.matches(Regex("^0x[0-9a-fA-F]+$"))) { "RPC returned an invalid balance" }
        val wei = BigInteger(hex.substring(2), 16)
        return formatTbnb(wei)
    }

    private fun rpc(method: String, params: String): JSONObject {
        val connection = (URL(RPC_URL).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = TIMEOUT_MS
            readTimeout = TIMEOUT_MS
            doOutput = true
            useCaches = false
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
        }
        try {
            val request = """{"jsonrpc":"2.0","id":1,"method":"$method","params":$params}"""
            connection.outputStream.use { it.write(request.toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
                ?: throw IllegalStateException("RPC returned an empty response")
            check(status in 200..299) { "RPC request failed (HTTP $status)" }
            val json = JSONObject(body)
            check(!json.has("error") || json.isNull("error")) { "RPC rejected the read-only request" }
            check(json.optString("jsonrpc") == "2.0" && json.optInt("id") == 1) {
                "RPC response did not match the request"
            }
            return json
        } finally {
            connection.disconnect()
        }
    }

    internal fun formatTbnb(wei: BigInteger): String {
        require(wei.signum() >= 0) { "Balance cannot be negative" }
        return BigDecimal(wei).divide(BigDecimal.TEN.pow(18))
            .setScale(6, RoundingMode.DOWN).toPlainString()
    }
}
