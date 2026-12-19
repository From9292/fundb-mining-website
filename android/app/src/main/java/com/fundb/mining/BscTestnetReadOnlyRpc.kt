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
    private const val EXPECTED_CHAIN_ID = FundbEconomics.TESTNET_CHAIN_ID_HEX
    private const val FUNDB_CONTRACT = FundbEconomics.TOKEN_CONTRACT
    private const val FUNDB_DECIMALS = FundbEconomics.TOKEN_DECIMALS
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

    /**
     * Reads the selected FUNDB ERC-20 balance on BSC Testnet only.
     * Confirms deployed contract code and decimals() before balanceOf().
     */
    fun getFundbBalance(address: String): String {
        require(address.matches(Regex("^0x[0-9a-fA-F]{40}$"))) { "Invalid public address" }
        val chainId = rpc("eth_chainId", "[]").optString("result").lowercase()
        check(chainId == EXPECTED_CHAIN_ID) { "RPC endpoint is not BNB Smart Chain Testnet (97)" }

        val code = rpc("eth_getCode", "[${JSONObject.quote(FUNDB_CONTRACT)}, \"latest\"]").optString("result")
        check(code.matches(Regex("^0x[0-9a-fA-F]+$")) && !code.matches(Regex("^0x0*$"))) {
            "Selected FUNDB contract is not deployed on BNB Smart Chain Testnet"
        }

        val contract = JSONObject.quote(FUNDB_CONTRACT)
        val decimalsResult = rpc("eth_call", "[{\"to\":$contract,\"data\":\"0x313ce567\"}, \"latest\"]")
            .optString("result")
        require(decimalsResult.matches(Regex("^0x[0-9a-fA-F]{64}$"))) {
            "FUNDB contract returned invalid decimals data"
        }
        val decimals = BigInteger(decimalsResult.substring(2), 16)
        check(decimals == BigInteger.valueOf(FUNDB_DECIMALS.toLong())) {
            "FUNDB contract decimals do not match the verified 18-decimal token"
        }

        val addressWord = address.substring(2).lowercase().padStart(64, '0')
        val balanceData = "0x70a08231$addressWord"
        val balanceResult = rpc(
            "eth_call",
            "[{\"to\":$contract,\"data\":${JSONObject.quote(balanceData)}}, \"latest\"]"
        ).optString("result")
        require(balanceResult.matches(Regex("^0x[0-9a-fA-F]{64}$"))) {
            "FUNDB contract returned an invalid balance"
        }
        return formatFundb(BigInteger(balanceResult.substring(2), 16))
    }

    /** Reads totalSupply() from the verified FUNDB testnet contract; this is not mainnet supply. */
    fun getFundbTotalSupply(): String {
        val chainId = rpc("eth_chainId", "[]").optString("result").lowercase()
        check(chainId == EXPECTED_CHAIN_ID) { "RPC endpoint is not BNB Smart Chain Testnet (97)" }
        val contract = JSONObject.quote(FUNDB_CONTRACT)
        val code = rpc("eth_getCode", "[$contract, \"latest\"]").optString("result")
        check(code.matches(Regex("^0x[0-9a-fA-F]+$")) && !code.matches(Regex("^0x0*$"))) {
            "Selected FUNDB contract is not deployed on BNB Smart Chain Testnet"
        }
        val decimalsResult = rpc("eth_call", "[{\"to\":$contract,\"data\":\"0x313ce567\"}, \"latest\"]")
            .optString("result")
        require(decimalsResult.matches(Regex("^0x[0-9a-fA-F]{64}$"))) {
            "FUNDB contract returned invalid decimals data"
        }
        check(BigInteger(decimalsResult.substring(2), 16) == BigInteger.valueOf(FUNDB_DECIMALS.toLong())) {
            "FUNDB contract decimals do not match the verified 18-decimal token"
        }
        val supplyResult = rpc("eth_call", "[{\"to\":$contract,\"data\":\"0x18160ddd\"}, \"latest\"]")
            .optString("result")
        require(supplyResult.matches(Regex("^0x[0-9a-fA-F]{64}$"))) {
            "FUNDB contract returned invalid totalSupply data"
        }
        return formatFundb(BigInteger(supplyResult.substring(2), 16))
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

    internal fun formatTbnb(wei: BigInteger): String = formatUnits(wei, 18)

    internal fun formatFundb(rawAmount: BigInteger): String = formatUnits(rawAmount, FUNDB_DECIMALS)

    private fun formatUnits(rawAmount: BigInteger, decimals: Int): String {
        require(rawAmount.signum() >= 0) { "Balance cannot be negative" }
        return BigDecimal(rawAmount).divide(BigDecimal.TEN.pow(decimals))
            .setScale(6, RoundingMode.DOWN).toPlainString()
    }
}
