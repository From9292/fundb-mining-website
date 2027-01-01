package com.fundb.mining

import org.json.JSONObject
import java.math.BigInteger
import java.net.HttpURLConnection
import java.net.URL

/**
 * BNB Chain Testnet EOA gas sponsorship through NodeReal MegaFuel.
 * Fail-closed: this class never falls back to user-paid gas and never sends
 * unless the provider explicitly confirms sponsorship eligibility.
 */
internal object MegaFuelPaymasterRpc {
    private const val PAYMASTER_URL = "https://bsc-megafuel-testnet.nodereal.io/"
    private const val BSC_RPC_URL = "https://bsc-testnet-dataseed.bnbchain.org"
    private const val EXPECTED_CHAIN_ID = "0x61"
    private const val FUNDB_CONTRACT = "0x6903A593920F9aA15D0673048A4D4eb40c5eE827"
    private const val TIMEOUT_MS = 12_000
    private const val REQUIRED_CONFIRMATIONS = 12L
    private val MAX_TOKEN_GAS = BigInteger.valueOf(150_000L)

    data class Prepared(
        val chainId: Long,
        val sender: String,
        val recipient: String,
        val nonce: BigInteger,
        val gasLimit: Long,
        val amountRaw: BigInteger,
        val fundbToken: Boolean,
        val sponsorName: String
    )

    fun prepareNative(sender: String, recipient: String, amountWei: BigInteger): Prepared {
        requireAddress(sender); requireAddress(recipient)
        require(amountWei.signum() > 0 && amountWei.bitLength() <= 256) { "Enter a valid positive tBNB amount" }
        verifyPaymasterChain()
        val estimate = quantity(rpc(BSC_RPC_URL, "eth_estimateGas",
            """[{"from":${JSONObject.quote(sender)},"to":${JSONObject.quote(recipient)},"value":${JSONObject.quote(toHex(amountWei))}}, "pending"]"""))
        require(estimate <= BigInteger.valueOf(21_000L)) {
            "This recipient requires contract execution; only standard native transfers are supported"
        }
        val senderBalance = quantity(rpc(BSC_RPC_URL, "eth_getBalance",
            "[${JSONObject.quote(sender)}, \"pending\"]"))
        require(senderBalance >= amountWei) { "Insufficient tBNB balance for the transfer amount" }
        val gas = 21_000L
        val eligibility = checkSponsorable(sender, recipient, amountWei, "0x", gas)
        val nonce = quantity(rpc(PAYMASTER_URL, "eth_getTransactionCount",
            "[${JSONObject.quote(sender)}, \"pending\"]"))
        return Prepared(97L, sender, recipient, nonce, gas, amountWei, false, eligibility)
    }

    fun prepareFundb(sender: String, recipient: String, amountRaw: BigInteger): Prepared {
        requireAddress(sender); requireAddress(recipient)
        require(amountRaw.signum() > 0 && amountRaw.bitLength() <= 256) { "Enter a valid positive FUNDB amount" }
        verifyPaymasterChain()
        val code = rpc(BSC_RPC_URL, "eth_getCode",
            "[${JSONObject.quote(FUNDB_CONTRACT)}, \"latest\"]").optString("result")
        check(code.matches(Regex("^0x[0-9a-fA-F]+$")) && code != "0x0" && code != "0x") {
            "The configured FUNDB testnet contract has no deployed bytecode"
        }
        val decimals = quantity(rpc(BSC_RPC_URL, "eth_call",
            """[{"to":${JSONObject.quote(FUNDB_CONTRACT)},"data":"0x313ce567"}, "latest"]"""))
        check(decimals == BigInteger.valueOf(18)) { "The verified FUNDB testnet contract did not return 18 decimals" }
        val balanceData = "0x70a08231" + recipientAddressWord(sender)
        val tokenBalance = quantity(rpc(BSC_RPC_URL, "eth_call",
            """[{"to":${JSONObject.quote(FUNDB_CONTRACT)},"data":${JSONObject.quote(balanceData)}}, "latest"]"""))
        require(tokenBalance >= amountRaw) { "Insufficient FUNDB token balance" }
        val transferData = encodeTransfer(recipient, amountRaw)
        val estimate = quantity(rpc(BSC_RPC_URL, "eth_estimateGas",
            """[{"from":${JSONObject.quote(sender)},"to":${JSONObject.quote(FUNDB_CONTRACT)},"value":"0x0","data":${JSONObject.quote(transferData)}}, "pending"]"""))
        require(estimate in BigInteger.valueOf(50_000L)..MAX_TOKEN_GAS) {
            "FUNDB transfer gas estimate is outside FundB's safe sponsorship limit"
        }
        val gas = estimate.toLong()
        val eligibility = checkSponsorable(sender, FUNDB_CONTRACT, BigInteger.ZERO, transferData, gas)
        val nonce = quantity(rpc(PAYMASTER_URL, "eth_getTransactionCount",
            "[${JSONObject.quote(sender)}, \"pending\"]"))
        return Prepared(97L, sender, recipient, nonce, gas, amountRaw, true, eligibility)
    }

    fun submitSignedTransaction(rawTransaction: ByteArray): String {
        require(rawTransaction.isNotEmpty() && rawTransaction.size <= 16_384) { "Signed transaction is invalid" }
        val rawHex = "0x" + rawTransaction.joinToString("") { "%02x".format(it) }
        val response = rpc(PAYMASTER_URL, "eth_sendRawTransaction", "[${JSONObject.quote(rawHex)}]")
        val hash = response.optString("result")
        check(hash.matches(Regex("^0x[0-9a-fA-F]{64}$"))) {
            "MegaFuel did not return a valid transaction hash"
        }
        return hash
    }

    fun transactionReceipt(txHash: String): JSONObject? {
        require(txHash.matches(Regex("^0x[0-9a-fA-F]{64}$"))) { "Transaction hash is invalid" }
        val chain = rpc(BSC_RPC_URL, "eth_chainId", "[]").optString("result").lowercase()
        check(chain == EXPECTED_CHAIN_ID) { "Receipt RPC is not BNB Smart Chain Testnet (chain ID 97)" }
        val result = rpc(BSC_RPC_URL, "eth_getTransactionReceipt", "[${JSONObject.quote(txHash)}]")
            .opt("result")
        if (result == null || result == JSONObject.NULL) return null
        val receipt = result as? JSONObject
            ?: throw IllegalStateException("RPC returned an invalid transaction receipt")
        check(receiptMatchesHash(txHash, receipt)) { "RPC receipt hash does not match the submitted transaction" }
        val receiptBlock = quantity(JSONObject().put("result", receipt.optString("blockNumber")))
        val latestBlock = quantity(rpc(BSC_RPC_URL, "eth_blockNumber", "[]"))
        if (!hasRequiredConfirmations(receiptBlock, latestBlock)) return null
        return receipt
    }

    internal fun receiptMatchesHash(txHash: String, receipt: JSONObject): Boolean =
        txHash.matches(Regex("^0x[0-9a-fA-F]{64}$")) &&
            receipt.optString("transactionHash").equals(txHash, ignoreCase = true)

    internal fun hasRequiredConfirmations(receiptBlock: BigInteger, latestBlock: BigInteger): Boolean =
        latestBlock >= receiptBlock &&
            latestBlock.subtract(receiptBlock).add(BigInteger.ONE) >= BigInteger.valueOf(REQUIRED_CONFIRMATIONS)

    internal fun encodeTransfer(recipient: String, amountRaw: BigInteger): String {
        requireAddress(recipient)
        require(amountRaw.signum() > 0 && amountRaw.bitLength() <= 256)
        return "0xa9059cbb" + recipientAddressWord(recipient) + amountRaw.toString(16).padStart(64, '0')
    }

    internal fun isSponsorable(response: JSONObject): Boolean {
        if (response.has("error") && !response.isNull("error")) return false
        val result = response.opt("result")
        if (result is JSONObject) {
            return result.optBoolean("Sponsorable", result.optBoolean("is_sponsorable", result.optBoolean("isSponsorable", false)))
        }
        return result == true
    }

    internal fun fundbSponsorName(response: JSONObject): String? {
        if (!isSponsorable(response)) return null
        val result = response.optJSONObject("result") ?: return null
        val name = result.optString("SponsorName")
            .ifBlank { result.optString("sponsorName") }
            .ifBlank { result.optString("sponsor_name") }
            .trim()
        return name.takeIf { it.equals("FundB", ignoreCase = true) }
    }

    private fun checkSponsorable(
        sender: String,
        to: String,
        value: BigInteger,
        data: String,
        gas: Long
    ): String {
        val params = JSONObject().apply {
            put("from", sender)
            put("to", to)
            put("value", toHex(value))
            put("data", data)
            put("gas", toHex(BigInteger.valueOf(gas)))
        }
        val response = rpc(PAYMASTER_URL, "pm_isSponsorable", "[${params}]")
        check(isSponsorable(response)) {
            "MegaFuel has not approved sponsorship for this transaction. No transaction was sent and no user-paid gas fallback was attempted."
        }
        val sponsor = fundbSponsorName(response)
        check(sponsor != null) {
            "MegaFuel matched a sponsor other than FundB or did not identify the sponsor. No transaction was signed or sent."
        }
        return sponsor
    }

    private fun verifyPaymasterChain() {
        val chain = rpc(PAYMASTER_URL, "eth_chainId", "[]").optString("result").lowercase()
        check(chain == EXPECTED_CHAIN_ID) { "MegaFuel endpoint is not BNB Smart Chain Testnet (chain ID 97)" }
        val standard = rpc(BSC_RPC_URL, "eth_chainId", "[]").optString("result").lowercase()
        check(standard == EXPECTED_CHAIN_ID) { "Read-only BNB RPC is not BNB Smart Chain Testnet (chain ID 97)" }
    }

    private fun recipientAddressWord(address: String): String {
        requireAddress(address)
        return address.removePrefix("0x").lowercase().padStart(64, '0')
    }

    private fun requireAddress(address: String) {
        require(address.matches(Regex("^0x[0-9a-fA-F]{40}$")) && !address.equals("0x0000000000000000000000000000000000000000", true)) {
            "Wallet address is invalid or is the zero address"
        }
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

    private fun rpc(endpoint: String, method: String, params: String): JSONObject {
        val connection = (URL(endpoint).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = TIMEOUT_MS
            readTimeout = TIMEOUT_MS
            doOutput = true
            useCaches = false
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
            if (endpoint == PAYMASTER_URL && method == "eth_sendRawTransaction") {
                setRequestProperty("User-Agent", "FundB-Wallet/1.0.2")
            }
        }
        try {
            val request = """{"jsonrpc":"2.0","id":1,"method":"$method","params":$params}"""
            connection.outputStream.use { it.write(request.toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
                ?: throw IllegalStateException("Paymaster returned an empty response")
            check(status in 200..299) { "Paymaster request failed (HTTP $status)" }
            val json = JSONObject(body)
            check(json.optString("jsonrpc") == "2.0" && json.optInt("id") == 1) {
                "Paymaster response did not match the request"
            }
            if (json.has("error") && !json.isNull("error")) {
                throw IllegalStateException(json.optJSONObject("error")?.optString("message") ?: "Paymaster rejected request")
            }
            return json
        } finally { connection.disconnect() }
    }
}
