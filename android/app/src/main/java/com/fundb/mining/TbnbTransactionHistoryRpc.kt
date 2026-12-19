package com.fundb.mining

import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.math.BigInteger
import java.math.RoundingMode
import java.net.HttpURLConnection
import java.net.URL

internal data class TbnbTransfer(
    val transactionHash: String,
    val blockNumber: BigInteger,
    val timestampSeconds: BigInteger,
    val fromAddress: String,
    val toAddress: String,
    val amount: String,
    val gasFee: String,
    val direction: String,
    val status: String
)

internal data class TbnbTransferPage(
    val transfers: List<TbnbTransfer>,
    val fromBlock: BigInteger,
    val toBlock: BigInteger,
    val nextOlderEndBlock: BigInteger?
)

/** Bounded, read-only tBNB history; each page requires 12 confirmations. */
internal object TbnbTransactionHistoryRpc {
    private const val RPC_URL = "https://bsc-testnet-dataseed.bnbchain.org"
    private const val EXPECTED_CHAIN_ID = FundbEconomics.TESTNET_CHAIN_ID_HEX
    private const val PAGE_BLOCKS = 32L
    private const val REQUIRED_CONFIRMATIONS = 12L
    private const val MAX_MATCHING_TRANSACTIONS = 80
    private const val TIMEOUT_MS = 8_000

    fun loadPage(address: String, olderEndBlock: BigInteger? = null): TbnbTransferPage {
        require(isAddress(address)) { "Invalid public wallet address" }
        val chainId = rpc("eth_chainId", "[]").optString("result").lowercase()
        check(chainId == EXPECTED_CHAIN_ID) { "RPC endpoint is not BNB Smart Chain Testnet (97)" }
        val latestHex = rpc("eth_blockNumber", "[]").optString("result")
        require(isHexQuantity(latestHex)) { "RPC returned an invalid block height" }
        val latest = BigInteger(latestHex.substring(2), 16)
        val latestConfirmed = latest.subtract(BigInteger.valueOf(REQUIRED_CONFIRMATIONS))
        if (latestConfirmed.signum() < 0) {
            return TbnbTransferPage(emptyList(), BigInteger.ZERO, BigInteger.ZERO, null)
        }
        val to = (olderEndBlock ?: latestConfirmed).min(latestConfirmed)
        if (to.signum() < 0) return TbnbTransferPage(emptyList(), BigInteger.ZERO, BigInteger.ZERO, null)
        val from = to.subtract(BigInteger.valueOf(PAGE_BLOCKS - 1)).max(BigInteger.ZERO)
        val all = ArrayList<TbnbTransfer>()
        var blockNumber = to
        while (blockNumber >= from) {
            val blockHex = "0x" + blockNumber.toString(16)
            val block = rpc("eth_getBlockByNumber", "[${JSONObject.quote(blockHex)}, true]")
                .optJSONObject("result") ?: throw IllegalStateException("RPC returned an invalid BSC block")
            val actualNumber = block.optString("number")
            val timestamp = block.optString("timestamp")
            require(isHexQuantity(actualNumber) && isHexQuantity(timestamp)) {
                "BSC block metadata is invalid"
            }
            val txs = block.optJSONArray("transactions")
                ?: throw IllegalStateException("BSC block did not include full transaction data")
            val candidates = JSONArray()
            for (index in 0 until txs.length()) {
                val tx = txs.optJSONObject(index) ?: continue
                val fromAddress = tx.optString("from")
                val toAddress = tx.optString("to")
                if (isAddress(fromAddress) && isAddress(toAddress) &&
                    (fromAddress.equals(address, true) || toAddress.equals(address, true))) {
                    candidates.put(tx)
                    if (all.size + candidates.length() > MAX_MATCHING_TRANSACTIONS) {
                        throw IllegalStateException("This block page contains unusually many wallet transactions. Narrower history paging is required; no partial history was displayed.")
                    }
                }
            }
            val receipts = linkedMapOf<String, JSONObject>()
            for (index in 0 until candidates.length()) {
                val tx = candidates.getJSONObject(index)
                val hash = tx.optString("hash")
                require(hash.matches(HASH_REGEX)) { "BSC transaction hash is invalid" }
                val receipt = rpc("eth_getTransactionReceipt", "[${JSONObject.quote(hash)}]")
                    .optJSONObject("result")
                    ?: throw IllegalStateException("A matching transaction receipt is not available yet")
                check(receipt.optString("transactionHash").equals(hash, ignoreCase = true) &&
                    receipt.optString("blockNumber").equals(actualNumber, ignoreCase = true)) {
                    "Transaction receipt does not match the requested transaction and block"
                }
                receipts[hash.lowercase()] = receipt
            }
            all.addAll(parseTransactions(address, BigInteger(actualNumber.substring(2), 16),
                BigInteger(timestamp.substring(2), 16), candidates, receipts))
            blockNumber = blockNumber.subtract(BigInteger.ONE)
        }
        val next = if (from.signum() > 0) from.subtract(BigInteger.ONE) else null
        return TbnbTransferPage(
            all.sortedWith(compareByDescending<TbnbTransfer> { it.blockNumber }
                .thenByDescending { it.transactionHash }),
            from, to, next
        )
    }

    internal fun parseTransactions(
        address: String,
        blockNumber: BigInteger,
        timestampSeconds: BigInteger,
        transactions: JSONArray,
        receipts: Map<String, JSONObject>
    ): List<TbnbTransfer> {
        require(isAddress(address)) { "Invalid public wallet address" }
        require(blockNumber.signum() >= 0 && timestampSeconds.signum() >= 0) { "Invalid block metadata" }
        val wallet = address.lowercase()
        val parsed = linkedMapOf<String, TbnbTransfer>()
        for (index in 0 until transactions.length()) {
            val tx = transactions.optJSONObject(index)
                ?: throw IllegalArgumentException("Transaction is not an object")
            val hash = tx.optString("hash")
            val from = tx.optString("from")
            val to = tx.optString("to")
            val valueHex = tx.optString("value")
            val gasPriceHex = tx.optString("gasPrice")
            require(hash.matches(HASH_REGEX) && isAddress(from) && isAddress(to) &&
                isHexQuantity(valueHex) && isHexQuantity(gasPriceHex)) {
                "Transaction contains invalid native transfer metadata"
            }
            val incoming = to.equals(wallet, true)
            val outgoing = from.equals(wallet, true)
            if (!incoming && !outgoing) continue
            val receipt = receipts[hash.lowercase()]
                ?: throw IllegalArgumentException("A matching transaction has no receipt")
            val statusHex = receipt.optString("status")
            val gasUsedHex = receipt.optString("gasUsed")
            val effectivePriceHex = receipt.optString("effectiveGasPrice").ifBlank { gasPriceHex }
            require((statusHex == "0x1" || statusHex == "0x0") &&
                isHexQuantity(gasUsedHex) && isHexQuantity(effectivePriceHex)) {
                "Transaction receipt is incomplete or invalid"
            }
            val success = statusHex == "0x1"
            val amountRaw = if (success) BigInteger(valueHex.substring(2), 16) else BigInteger.ZERO
            val gasFeeRaw = BigInteger(gasUsedHex.substring(2), 16) *
                BigInteger(effectivePriceHex.substring(2), 16)
            val direction = when {
                incoming && outgoing -> "Self transfer"
                incoming -> "Received"
                else -> "Sent"
            }
            parsed[hash.lowercase()] = TbnbTransfer(
                transactionHash = hash,
                blockNumber = blockNumber,
                timestampSeconds = timestampSeconds,
                fromAddress = from.lowercase(),
                toAddress = to.lowercase(),
                amount = formatTbnb(amountRaw),
                gasFee = formatTbnb(gasFeeRaw),
                direction = direction,
                status = if (success) "CONFIRMED" else "FAILED"
            )
        }
        return parsed.values.toList()
    }

    internal fun formatTbnb(wei: BigInteger): String {
        require(wei.signum() >= 0) { "Native amount cannot be negative" }
        return BigDecimal(wei).divide(BigDecimal.TEN.pow(18))
            .setScale(6, RoundingMode.DOWN).toPlainString()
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

    private fun isAddress(value: String): Boolean = value.matches(ADDRESS_REGEX)
    private fun isHexQuantity(value: String): Boolean = value.matches(HEX_QUANTITY_REGEX)
    private val ADDRESS_REGEX = Regex("^0x[0-9a-fA-F]{40}$")
    private val HASH_REGEX = Regex("^0x[0-9a-fA-F]{64}$")
    private val HEX_QUANTITY_REGEX = Regex("^0x[0-9a-fA-F]+$")
}
