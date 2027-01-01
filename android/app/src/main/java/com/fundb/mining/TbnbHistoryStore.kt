package com.fundb.mining

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.math.BigInteger

internal data class TbnbHistorySnapshot(
    val address: String,
    val transfers: List<TbnbTransfer>,
    val nextOlderEndBlock: BigInteger?
)

/** Restart-safe, address-scoped snapshot of public native BSC testnet activity. */
internal class TbnbHistoryStore private constructor(private val file: AtomicFile) {
    constructor(context: Context, address: String) : this(AtomicFile(File(context.noBackupFilesDir, fileName(address))))
    internal constructor(file: File) : this(AtomicFile(file))

    @Synchronized
    fun read(address: String): TbnbHistorySnapshot? {
        requireAddress(address)
        if (!file.baseFile.isFile) return null
        val bytes = file.openRead().use { input ->
            val output = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            try {
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (count == 0) continue
                    if (output.size() + count > MAX_FILE_BYTES) throw IOException("Saved tBNB history is oversized")
                    output.write(buffer, 0, count)
                }
                output.toByteArray()
            } finally { buffer.fill(0) }
        }
        return try {
            val root = JSONObject(bytes.toString(Charsets.UTF_8))
            if (root.optInt("version", -1) != SCHEMA_VERSION || root.optInt("chainId", -1) != CHAIN_ID) {
                throw IOException("Saved tBNB history belongs to an unsupported network or schema")
            }
            val savedAddress = root.optString("address")
            requireAddress(savedAddress)
            if (!savedAddress.equals(address, true)) return null
            val rows = root.optJSONArray("transfers") ?: throw IOException("Saved tBNB history has no transfer list")
            if (rows.length() > MAX_TRANSFERS) throw IOException("Saved tBNB history has too many transfers")
            val seen = HashSet<String>()
            val transfers = ArrayList<TbnbTransfer>(rows.length())
            for (i in 0 until rows.length()) {
                val row = rows.optJSONObject(i) ?: throw IOException("Saved tBNB transfer is invalid")
                val hash = row.optString("transactionHash")
                val block = parseUnsigned(row.optString("blockNumber"), "block number")
                val timestamp = parseUnsigned(row.optString("timestampSeconds"), "timestamp")
                val from = row.optString("fromAddress")
                val to = row.optString("toAddress")
                val amount = row.optString("amount")
                val fee = row.optString("gasFee")
                val direction = row.optString("direction")
                val status = row.optString("status")
                if (!hash.matches(HASH_REGEX) || !from.matches(ADDRESS_REGEX) || !to.matches(ADDRESS_REGEX) ||
                    !amount.matches(AMOUNT_REGEX) || !fee.matches(AMOUNT_REGEX) ||
                    direction !in DIRECTIONS || status !in STATUSES) {
                    throw IOException("Saved tBNB transfer contains invalid fields")
                }
                if (!seen.add(hash.lowercase())) continue
                transfers.add(TbnbTransfer(hash, block, timestamp, from, to, amount, fee, direction, status))
            }
            val cursorValue = root.opt("nextOlderEndBlock")
            val cursor = when (cursorValue) {
                null, JSONObject.NULL -> null
                is String -> parseUnsigned(cursorValue, "history cursor")
                else -> throw IOException("Saved tBNB history cursor is invalid")
            }
            TbnbHistorySnapshot(savedAddress, transfers, cursor)
        } catch (error: Exception) {
            if (error is IOException) throw error
            throw IOException("Saved tBNB history could not be read safely", error)
        } finally { bytes.fill(0) }
    }

    @Synchronized
    fun write(address: String, transfers: Collection<TbnbTransfer>, nextOlderEndBlock: BigInteger?) {
        requireAddress(address)
        require(transfers.size <= MAX_TRANSFERS) { "Too many tBNB transfers to persist safely" }
        require(nextOlderEndBlock == null || nextOlderEndBlock.signum() >= 0) { "Invalid tBNB history cursor" }
        val rows = JSONArray()
        val seen = HashSet<String>()
        transfers.forEach { tx ->
            require(tx.transactionHash.matches(HASH_REGEX) && tx.fromAddress.matches(ADDRESS_REGEX) && tx.toAddress.matches(ADDRESS_REGEX))
            require(tx.blockNumber.signum() >= 0 && tx.timestampSeconds.signum() >= 0)
            require(tx.amount.matches(AMOUNT_REGEX) && tx.gasFee.matches(AMOUNT_REGEX))
            require(tx.direction in DIRECTIONS && tx.status in STATUSES)
            if (seen.add(tx.transactionHash.lowercase())) {
                rows.put(JSONObject()
                    .put("transactionHash", tx.transactionHash)
                    .put("blockNumber", tx.blockNumber.toString())
                    .put("timestampSeconds", tx.timestampSeconds.toString())
                    .put("fromAddress", tx.fromAddress.lowercase())
                    .put("toAddress", tx.toAddress.lowercase())
                    .put("amount", tx.amount)
                    .put("gasFee", tx.gasFee)
                    .put("direction", tx.direction)
                    .put("status", tx.status))
            }
        }
        val bytes = JSONObject()
            .put("version", SCHEMA_VERSION)
            .put("chainId", CHAIN_ID)
            .put("address", address.lowercase())
            .put("nextOlderEndBlock", nextOlderEndBlock?.toString() ?: JSONObject.NULL)
            .put("transfers", rows).toString().toByteArray(Charsets.UTF_8)
        if (bytes.size > MAX_FILE_BYTES) { bytes.fill(0); throw IOException("tBNB history snapshot exceeds safe storage limit") }
        var output: java.io.FileOutputStream? = null
        try {
            output = file.startWrite()
            output.write(bytes)
            output.fd.sync()
            file.finishWrite(output)
        } catch (error: Exception) {
            if (output != null) file.failWrite(output)
            throw error
        } finally { bytes.fill(0) }
    }

    private fun requireAddress(address: String) {
        require(address.matches(ADDRESS_REGEX)) { "Invalid public wallet address" }
    }

    private fun parseUnsigned(value: String, field: String): BigInteger {
        if (!value.matches(UNSIGNED_REGEX)) throw IOException("Saved tBNB $field is invalid")
        return try { BigInteger(value) } catch (error: NumberFormatException) {
            throw IOException("Saved tBNB $field is invalid", error)
        }
    }

    private companion object {
        const val SCHEMA_VERSION = 1
        const val CHAIN_ID = 97
        const val MAX_TRANSFERS = 10_000
        const val MAX_FILE_BYTES = 2 * 1024 * 1024
        val ADDRESS_REGEX = Regex("^0x[0-9a-fA-F]{40}$")
        val HASH_REGEX = Regex("^0x[0-9a-fA-F]{64}$")
        val UNSIGNED_REGEX = Regex("^(0|[1-9][0-9]{0,77})$")
        val AMOUNT_REGEX = Regex("^(0|[1-9][0-9]{0,59})\\.[0-9]{6}$")
        val DIRECTIONS = setOf("Received", "Sent", "Self transfer")
        val STATUSES = setOf("CONFIRMED", "FAILED")
        fun fileName(address: String): String {
            require(address.matches(ADDRESS_REGEX)) { "Invalid public wallet address" }
            return "fundb-tbnb-history-${address.removePrefix("0x").lowercase()}.json"
        }
    }
}
