package com.fundb.mining

import org.json.JSONArray
import org.json.JSONObject
import java.math.BigInteger
import java.net.HttpURLConnection
import java.net.URL

/** A confirmed, read-only FUNDB ERC-20 transfer from the recent bounded scan window. */
internal data class FundbTransfer(
    val transactionHash: String,
    val blockNumber: BigInteger,
    val logIndex: BigInteger,
    val amount: String,
    val incoming: Boolean,
    val confirmations: BigInteger
)

/** A bounded page of confirmed FUNDB activity, with an explicit older-page cursor. */
internal data class FundbTransferPage(
    val transfers: List<FundbTransfer>,
    val fromBlock: BigInteger,
    val toBlock: BigInteger,
    val nextOlderEndBlock: BigInteger?
)

/**
 * Paginated, read-only FUNDB ERC-20 history. Each RPC page covers at most 2,000
 * blocks, is confirmation-gated, and returns an exclusive older-page cursor.
 * Native tBNB transfers still require a transaction indexer and are not included.
 */
internal object FundbTokenHistoryRpc {
    private const val RPC_URL = "https://bsc-testnet-dataseed.bnbchain.org"
    private const val EXPECTED_CHAIN_ID = FundbEconomics.TESTNET_CHAIN_ID_HEX
    private const val FUNDB_CONTRACT = FundbEconomics.TOKEN_CONTRACT
    private const val TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
    private const val SCAN_BLOCKS = 2_000L
    private const val REQUIRED_CONFIRMATIONS = 12L
    private const val TIMEOUT_MS = 8_000

    fun recentTransfers(address: String): List<FundbTransfer> = loadPage(address).transfers

    /**
     * Loads one bounded page. Pass nextOlderEndBlock from the previous result
     * to continue backwards without overlapping block ranges. A null cursor
     * starts at the newest fully-confirmed block.
     */
    fun loadPage(address: String, olderEndBlock: BigInteger? = null): FundbTransferPage {
        require(address.matches(Regex("^0x[0-9a-fA-F]{40}$"))) { "Invalid public address" }
        val chainId = rpc("eth_chainId", "[]").optString("result").lowercase()
        check(chainId == EXPECTED_CHAIN_ID) { "RPC endpoint is not BNB Smart Chain Testnet (97)" }

        val contractCode = rpc(
            "eth_getCode",
            "[${JSONObject.quote(FUNDB_CONTRACT)}, \"latest\"]"
        ).optString("result")
        check(contractCode.matches(Regex("^0x[0-9a-fA-F]+$")) && !contractCode.matches(Regex("^0x0*$"))) {
            "Selected FUNDB contract is not deployed on BNB Smart Chain Testnet"
        }
        val decimalsResult = rpc(
            "eth_call",
            "[{\"to\":${JSONObject.quote(FUNDB_CONTRACT)},\"data\":\"0x313ce567\"}, \"latest\"]"
        ).optString("result")
        require(decimalsResult.matches(Regex("^0x[0-9a-fA-F]{64}$"))) {
            "FUNDB contract returned invalid decimals data"
        }
        check(BigInteger(decimalsResult.substring(2), 16) == BigInteger.valueOf(FundbEconomics.TOKEN_DECIMALS.toLong())) {
            "FUNDB contract decimals do not match the verified 18-decimal token"
        }

        val latestHex = rpc("eth_blockNumber", "[]").optString("result")
        require(latestHex.matches(Regex("^0x[0-9a-fA-F]+$"))) { "RPC returned an invalid block height" }
        val latest = BigInteger(latestHex.substring(2), 16)
        val bounds = calculatePageBounds(latest, olderEndBlock)
            ?: return FundbTransferPage(emptyList(), BigInteger.ZERO, BigInteger.ZERO, null)
        val (from, to) = bounds
        val addressTopic = addressTopic(address)
        val incoming = getLogs(from, to, addressTopic, true)
        val outgoing = getLogs(from, to, addressTopic, false)
        val combined = JSONArray()
        for (i in 0 until incoming.length()) combined.put(incoming.getJSONObject(i))
        for (i in 0 until outgoing.length()) combined.put(outgoing.getJSONObject(i))
        val next = if (from.signum() > 0) from.subtract(BigInteger.ONE) else null
        return FundbTransferPage(parseLogs(address, latest, combined), from, to, next)
    }

    /** Returns an inclusive [from, to] range of at most 2,000 confirmed blocks. */
    internal fun calculatePageBounds(
        latestBlock: BigInteger,
        requestedEndBlock: BigInteger? = null
    ): Pair<BigInteger, BigInteger>? {
        require(latestBlock.signum() >= 0) { "Invalid latest block" }
        val latestConfirmed = latestBlock.subtract(BigInteger.valueOf(REQUIRED_CONFIRMATIONS))
        if (latestConfirmed.signum() < 0) return null
        val to = (requestedEndBlock ?: latestConfirmed).min(latestConfirmed)
        if (to.signum() < 0) return null
        val from = to.subtract(BigInteger.valueOf(SCAN_BLOCKS - 1)).max(BigInteger.ZERO)
        return from to to
    }

    internal fun addressTopic(address: String): String {
        require(address.matches(Regex("^0x[0-9a-fA-F]{40}$"))) { "Invalid public address" }
        return "0x" + address.substring(2).lowercase().padStart(64, '0')
    }

    private fun getLogs(
        from: BigInteger,
        to: BigInteger,
        addressTopic: String,
        incoming: Boolean
    ): JSONArray {
        val topics = JSONArray().put(TRANSFER_TOPIC)
        if (incoming) {
            topics.put(JSONObject.NULL).put(addressTopic)
        } else {
            topics.put(addressTopic)
        }
        val filter = JSONObject()
            .put("fromBlock", "0x" + from.toString(16))
            .put("toBlock", "0x" + to.toString(16))
            .put("address", FUNDB_CONTRACT)
            .put("topics", topics)
        val result = rpc("eth_getLogs", JSONArray().put(filter).toString())
        return result.optJSONArray("result")
            ?: throw IllegalStateException("RPC returned an invalid transfer-log result")
    }

    /** Strict parser kept separate so malformed or unconfirmed logs can be tested without a network. */
    internal fun parseLogs(
        address: String,
        latestBlock: BigInteger,
        logs: JSONArray
    ): List<FundbTransfer> {
        require(address.matches(Regex("^0x[0-9a-fA-F]{40}$"))) { "Invalid public address" }
        require(latestBlock.signum() >= 0) { "Invalid latest block" }
        val wallet = address.lowercase()
        val minConfirmations = BigInteger.valueOf(REQUIRED_CONFIRMATIONS)
        val unique = linkedMapOf<String, FundbTransfer>()

        for (i in 0 until logs.length()) {
            val log = logs.optJSONObject(i)
                ?: throw IllegalArgumentException("Transfer log is not an object")
            if (!log.optString("address").equals(FUNDB_CONTRACT, ignoreCase = true)) continue

            val topics = log.optJSONArray("topics")
                ?: throw IllegalArgumentException("Transfer log has no topics")
            if (topics.length() < 3 || !topics.optString(0).equals(TRANSFER_TOPIC, ignoreCase = true)) continue

            val fromTopic = topics.optString(1)
            val toTopic = topics.optString(2)
            require(fromTopic.matches(Regex("^0x[0-9a-fA-F]{64}$")) &&
                toTopic.matches(Regex("^0x[0-9a-fA-F]{64}$"))) {
                "Transfer log contains an invalid address topic"
            }
            val fromAddress = "0x" + fromTopic.takeLast(40).lowercase()
            val toAddress = "0x" + toTopic.takeLast(40).lowercase()
            val incoming = toAddress == wallet
            if (!incoming && fromAddress != wallet) continue

            val blockHex = log.optString("blockNumber")
            val indexHex = log.optString("logIndex")
            val txHash = log.optString("transactionHash")
            val data = log.optString("data")
            require(blockHex.matches(Regex("^0x[0-9a-fA-F]+$")) &&
                indexHex.matches(Regex("^0x[0-9a-fA-F]+$")) &&
                txHash.matches(Regex("^0x[0-9a-fA-F]{64}$")) &&
                data.matches(Regex("^0x[0-9a-fA-F]{64}$"))) {
                "Transfer log contains invalid transaction data"
            }
            val block = BigInteger(blockHex.substring(2), 16)
            val confirmations = latestBlock.subtract(block).add(BigInteger.ONE)
            if (confirmations < minConfirmations || block > latestBlock) continue

            val amount = BigscAmount.format(BigInteger(data.substring(2), 16))
            val logIndex = BigInteger(indexHex.substring(2), 16)
            val key = txHash.lowercase() + ":" + logIndex.toString(16)
            unique[key] = FundbTransfer(
                transactionHash = txHash,
                blockNumber = block,
                logIndex = logIndex,
                amount = amount,
                incoming = incoming,
                confirmations = confirmations
            )
        }

        return unique.values.sortedWith(
            compareByDescending<FundbTransfer> { it.blockNumber }
                .thenByDescending { it.logIndex }
        )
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

    private object BigscAmount {
        fun format(raw: BigInteger): String {
            require(raw.signum() >= 0) { "Transfer amount cannot be negative" }
            val whole = raw.divide(BigInteger.TEN.pow(FundbEconomics.TOKEN_DECIMALS))
            val fraction = raw.remainder(BigInteger.TEN.pow(18)).toString().padStart(18, '0').take(6)
            return "$whole.$fraction"
        }
    }
}
