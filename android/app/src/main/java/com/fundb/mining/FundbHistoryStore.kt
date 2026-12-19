package com.fundb.mining

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.math.BigInteger

/** A restart-safe snapshot of public FUNDB transfer metadata; it never contains wallet secrets. */
internal data class FundbHistorySnapshot(
    val address: String,
    val transfers: List<FundbTransfer>,
    val nextOlderEndBlock: BigInteger?
)

/**
 * Atomically persists read-only BSC testnet FUNDB history in no-backup app storage.
 * Data is scoped to the public wallet address, chain and contract. Corrupt or
 * incompatible snapshots fail closed and are never silently overwritten.
 */
internal class FundbHistoryStore private constructor(private val file: AtomicFile) {
    constructor(context: Context, address: String) : this(
        AtomicFile(File(context.noBackupFilesDir, fileName(address)))
    )

    internal constructor(file: File) : this(AtomicFile(file))

    @Synchronized
    fun read(address: String): FundbHistorySnapshot? {
        requireAddress(address)
        if (!file.baseFile.isFile) return null
        val bytes = file.openRead().use { input ->
            val output = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(8 * 1024)
            try {
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (count == 0) continue
                    if (output.size() + count > MAX_FILE_BYTES) {
                        throw IOException("Saved FUNDB history is oversized")
                    }
                    output.write(buffer, 0, count)
                }
                output.toByteArray()
            } finally {
                buffer.fill(0)
            }
        }
        return try {
            val root = JSONObject(bytes.toString(Charsets.UTF_8))
            if (root.optInt("version", -1) != SCHEMA_VERSION ||
                root.optInt("chainId", -1) != CHAIN_ID ||
                !root.optString("contract").equals(CONTRACT, ignoreCase = true)
            ) throw IOException("Saved FUNDB history belongs to an unsupported network or schema")

            val savedAddress = root.optString("address")
            requireAddress(savedAddress)
            if (!savedAddress.equals(address, ignoreCase = true)) return null

            val rows = root.optJSONArray("transfers")
                ?: throw IOException("Saved FUNDB history has no transfer list")
            if (rows.length() > MAX_TRANSFERS) throw IOException("Saved FUNDB history has too many transfers")
            val transfers = ArrayList<FundbTransfer>(rows.length())
            val seen = HashSet<String>()
            for (index in 0 until rows.length()) {
                val row = rows.optJSONObject(index)
                    ?: throw IOException("Saved FUNDB transfer is invalid")
                val hash = row.optString("transactionHash")
                val block = parseUnsigned(row.optString("blockNumber"), "block number")
                val logIndex = parseUnsigned(row.optString("logIndex"), "log index")
                val amount = row.optString("amount")
                val confirmations = parseUnsigned(row.optString("confirmations"), "confirmations")
                if (!hash.matches(HASH_REGEX) || !amount.matches(AMOUNT_REGEX) ||
                    confirmations.signum() <= 0 || !row.has("incoming") ||
                    row.isNull("incoming")
                ) throw IOException("Saved FUNDB transfer contains invalid fields")
                val key = hash.lowercase() + ":" + logIndex.toString(16)
                if (!seen.add(key)) continue
                transfers.add(
                    FundbTransfer(
                        transactionHash = hash,
                        blockNumber = block,
                        logIndex = logIndex,
                        amount = amount,
                        incoming = row.getBoolean("incoming"),
                        confirmations = confirmations
                    )
                )
            }
            val cursorValue = root.opt("nextOlderEndBlock")
            val cursor = when (cursorValue) {
                null, JSONObject.NULL -> null
                is String -> parseUnsigned(cursorValue, "history cursor")
                else -> throw IOException("Saved FUNDB history cursor is invalid")
            }
            FundbHistorySnapshot(savedAddress, transfers, cursor)
        } catch (error: Exception) {
            if (error is IOException) throw error
            throw IOException("Saved FUNDB history could not be read safely", error)
        } finally {
            bytes.fill(0)
        }
    }

    @Synchronized
    fun write(address: String, transfers: Collection<FundbTransfer>, nextOlderEndBlock: BigInteger?) {
        requireAddress(address)
        require(transfers.size <= MAX_TRANSFERS) { "Too many FUNDB transfers to persist safely" }
        require(nextOlderEndBlock == null || nextOlderEndBlock.signum() >= 0) {
            "Invalid FUNDB history cursor"
        }
        val rows = JSONArray()
        val seen = HashSet<String>()
        transfers.forEach { transfer ->
            require(transfer.transactionHash.matches(HASH_REGEX)) { "Invalid FUNDB transaction hash" }
            require(transfer.blockNumber.signum() >= 0 && transfer.logIndex.signum() >= 0) {
                "Invalid FUNDB transfer position"
            }
            require(transfer.amount.matches(AMOUNT_REGEX)) { "Invalid FUNDB transfer amount" }
            require(transfer.confirmations.signum() > 0) { "Invalid FUNDB transfer confirmations" }
            val key = transfer.transactionHash.lowercase() + ":" + transfer.logIndex.toString(16)
            if (seen.add(key)) {
                rows.put(
                    JSONObject()
                        .put("transactionHash", transfer.transactionHash)
                        .put("blockNumber", transfer.blockNumber.toString())
                        .put("logIndex", transfer.logIndex.toString())
                        .put("amount", transfer.amount)
                        .put("incoming", transfer.incoming)
                        .put("confirmations", transfer.confirmations.toString())
                )
            }
        }
        val root = JSONObject()
            .put("version", SCHEMA_VERSION)
            .put("chainId", CHAIN_ID)
            .put("contract", CONTRACT)
            .put("address", address.lowercase())
            .put("nextOlderEndBlock", nextOlderEndBlock?.toString() ?: JSONObject.NULL)
            .put("transfers", rows)
        val bytes = root.toString().toByteArray(Charsets.UTF_8)
        if (bytes.size > MAX_FILE_BYTES) {
            bytes.fill(0)
            throw IOException("FUNDB history snapshot exceeds the safe storage limit")
        }
        var output: java.io.FileOutputStream? = null
        try {
            output = file.startWrite()
            output.write(bytes)
            output.fd.sync()
            file.finishWrite(output)
        } catch (error: Exception) {
            if (output != null) file.failWrite(output)
            throw error
        } finally {
            bytes.fill(0)
        }
    }

    private fun requireAddress(address: String) {
        require(address.matches(ADDRESS_REGEX)) { "Invalid public wallet address" }
    }

    private fun parseUnsigned(value: String, field: String): BigInteger {
        if (!value.matches(UNSIGNED_REGEX)) throw IOException("Saved FUNDB $field is invalid")
        return try {
            BigInteger(value)
        } catch (error: NumberFormatException) {
            throw IOException("Saved FUNDB $field is invalid", error)
        }
    }

    private companion object {
        const val SCHEMA_VERSION = 1
        const val CHAIN_ID = 97
        const val CONTRACT = "0x6903a593920f9aa15d0673048a4d4eb40c5ee827"
        const val MAX_TRANSFERS = 10_000
        const val MAX_FILE_BYTES = 2 * 1024 * 1024
        fun fileName(address: String): String {
            require(address.matches(ADDRESS_REGEX)) { "Invalid public wallet address" }
            return "fundb-fundb-history-${address.removePrefix("0x").lowercase()}.json"
        }
        val ADDRESS_REGEX = Regex("^0x[0-9a-fA-F]{40}$")
        val HASH_REGEX = Regex("^0x[0-9a-fA-F]{64}$")
        val UNSIGNED_REGEX = Regex("^(0|[1-9][0-9]{0,77})$")
        val AMOUNT_REGEX = Regex("^(0|[1-9][0-9]{0,59})\\.[0-9]{6}$")
    }
}
