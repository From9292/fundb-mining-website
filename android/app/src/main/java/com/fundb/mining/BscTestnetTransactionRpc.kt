package com.fundb.mining

import org.json.JSONObject
import java.math.BigInteger
import java.net.HttpURLConnection
import java.net.URL

/** BNB Chain testnet-only RPC lifecycle for plain native tBNB transfers. */
internal object BscTestnetTransactionRpc {
    private const val RPC_URL = "https://bsc-testnet-dataseed.bnbchain.org"
    private const val EXPECTED_CHAIN_ID = "0x61"
    private const val GAS_LIMIT = 21_000L
    private const val MAX_GAS_PRICE_WEI = 1_000_000_000_000L
    private const val TIMEOUT_MS = 10_000

    data class PreparedTransfer(
        val chainId: Long,
        val sender: String,
        val recipient: String,
        val nonce: BigInteger,
        val gasPriceWei: BigInteger,
        val gasLimit: Long,
        val amountWei: BigInteger,
        val feeWei: BigInteger,
        val senderBalanceWei: BigInteger
    )

    data class Receipt(val transactionHash: String, val status: String, val blockNumber: BigInteger, val confirmations: Long)

    fun prepareNativeTransfer(sender: String, recipient: String, amountWei: BigInteger): PreparedTransfer {
        requireAddress(sender)
        requireAddress(recipient)
        require(amountWei.signum() > 0 && amountWei.bitLength() <= 256) { "Enter a valid positive tBNB amount" }
        verifyChain()
        val nonce = quantity(rpc("eth_getTransactionCount", "[${JSONObject.quote(sender)}, \"pending\"]"))
        val gasPrice = quantity(rpc("eth_gasPrice", "[]"))
        require(gasPrice.signum() > 0 && gasPrice <= BigInteger.valueOf(MAX_GAS_PRICE_WEI)) {
            "Current testnet gas price is outside FundB's safety limit"
        }
        val estimateParams = """[{"from":${JSONObject.quote(sender)},"to":${JSONObject.quote(recipient)},"value":${JSONObject.quote(toHex(amountWei))}}, "pending"]"""
        val estimatedGas = quantity(rpc("eth_estimateGas", estimateParams))
        require(estimatedGas <= BigInteger.valueOf(GAS_LIMIT)) {
            "This destination requires contract execution; FundB preview supports plain 21,000-gas native transfers only"
        }
        val fee = gasPrice.multiply(BigInteger.valueOf(GAS_LIMIT))
        val balance = quantity(rpc("eth_getBalance", "[${JSONObject.quote(sender)}, \"pending\"]"))
        require(balance >= amountWei.add(fee)) { "Insufficient tBNB for the transfer amount and estimated network fee" }
        return PreparedTransfer(97L, sender, recipient, nonce, gasPrice, GAS_LIMIT, amountWei, fee, balance)
    }

    /** Revalidates chain, nonce, gas price and balance immediately before broadcasting a user-confirmed signed tx. */
    fun broadcastConfirmed(prepared: PreparedTransfer, signedRawTransaction: ByteArray): String {
        require(prepared.chainId == 97L) { "Only BNB Smart Chain Testnet is supported" }
        require(signedRawTransaction.isNotEmpty()) { "Signed transaction is empty" }
        verifyChain()
        val nonceNow = quantity(rpc("eth_getTransactionCount", "[${JSONObject.quote(prepared.sender)}, \"pending\"]"))
        check(nonceNow == prepared.nonce) { "Wallet nonce changed. Review the transfer again before signing." }
        val gasPriceNow = quantity(rpc("eth_gasPrice", "[]"))
        check(gasPriceNow == prepared.gasPriceWei) { "Network fee changed. Review the transfer again before signing." }
        val balanceNow = quantity(rpc("eth_getBalance", "[${JSONObject.quote(prepared.sender)}, \"pending\"]"))
        check(balanceNow >= prepared.amountWei.add(prepared.feeWei)) {
            "Wallet balance changed. The transfer was not broadcast."
        }
        val hash = rpc("eth_sendRawTransaction", "[${JSONObject.quote("0x" + signedRawTransaction.joinToString("") { "%02x".format(it.toInt() and 0xff) })}]")
            .optString("result")
        require(hash.matches(Regex("^0x[0-9a-fA-F]{64}$"))) { "RPC did not return a valid transaction hash" }
        return hash
    }

    fun getReceipt(transactionHash: String): Receipt? {
        require(transactionHash.matches(Regex("^0x[0-9a-fA-F]{64}$"))) { "Transaction hash is invalid" }
        verifyChain()
        val result = rpc("eth_getTransactionReceipt", "[${JSONObject.quote(transactionHash)}]")
        if (result.isNull("result")) return null
        val receipt = result.getJSONObject("result")
        val hash = receipt.optString("transactionHash")
        val status = receipt.optString("status").lowercase()
        val block = quantity(JSONObject().put("result", receipt.optString("blockNumber")))
        require(hash.equals(transactionHash, ignoreCase = true) && status in setOf("0x1", "0x0")) {
            "RPC receipt did not match the submitted transaction"
        }
        val currentBlock = quantity(rpc("eth_blockNumber", "[]"))
        val confirmations = if (currentBlock >= block) currentBlock.subtract(block).add(BigInteger.ONE).coerceAtMost(BigInteger.valueOf(Long.MAX_VALUE)).toLong() else 0L
        return Receipt(hash, if (status == "0x1") "CONFIRMED" else "FAILED", block, confirmations)
    }

    internal fun parseAmountToWei(amount: String): BigInteger {
        val value = java.math.BigDecimal(amount.trim())
        require(value.signum() > 0 && value.scale() <= 18) { "Enter a tBNB amount with up to 18 decimal places" }
        return value.movePointRight(18).toBigIntegerExact()
    }

    internal fun formatWei(value: BigInteger): String {
        require(value.signum() >= 0) { "Wei amount cannot be negative" }
        return java.math.BigDecimal(value).movePointLeft(18).stripTrailingZeros().toPlainString()
    }

    private fun verifyChain() {
        val actual = rpc("eth_chainId", "[]").optString("result").lowercase()
        check(actual == EXPECTED_CHAIN_ID) { "RPC endpoint is not BNB Smart Chain Testnet (chain ID 97)" }
    }

    private fun requireAddress(address: String) {
        require(address.matches(Regex("^0x[0-9a-fA-F]{40}$"))) { "Wallet address is invalid" }
    }

    private fun quantity(response: JSONObject): BigInteger {
        val hex = response.optString("result")
        require(hex.matches(Regex("^0x[0-9a-fA-F]+$"))) { "RPC returned an invalid numeric result" }
        return BigInteger(hex.substring(2), 16)
    }

    private fun toHex(value: BigInteger): String {
        require(value.signum() >= 0)
        return "0x" + value.toString(16)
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
            check(!json.has("error") || json.isNull("error")) { "RPC rejected the transaction request" }
            check(json.optString("jsonrpc") == "2.0" && json.optInt("id") == 1) {
                "RPC response did not match the request"
            }
            return json
        } finally { connection.disconnect() }
    }
}
