package com.fundb.mining

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException

internal data class SponsoredSendRecord(
    val transactionHash: String,
    val sender: String,
    val recipient: String,
    val asset: String,
    val amount: String,
    val submittedAtMillis: Long,
    val status: String
)

/** Durable public transaction metadata only; no password, seed, signature or raw transaction is stored. */
internal class SponsoredSendHistoryStore private constructor(private val file: AtomicFile) {
    constructor(context: Context, address: String) : this(AtomicFile(File(context.noBackupFilesDir, fileName(address))))
    internal constructor(file: File) : this(AtomicFile(file))

    @Synchronized
    fun read(address: String): List<SponsoredSendRecord> {
        requireAddress(address)
        if (!file.baseFile.isFile) return emptyList()
        val bytes = file.openRead().use { input ->
            val out = java.io.ByteArrayOutputStream()
            val chunk = ByteArray(4096)
            try {
                while (true) {
                    val count = input.read(chunk)
                    if (count < 0) break
                    if (count == 0) continue
                    if (out.size() + count > MAX_BYTES) throw IOException("Sponsored send history is oversized")
                    out.write(chunk, 0, count)
                }
                out.toByteArray()
            } finally { chunk.fill(0) }
        }
        return try {
            val root = JSONObject(bytes.toString(Charsets.UTF_8))
            if (root.optInt("version", -1) != VERSION || root.optInt("chainId", -1) != CHAIN_ID) {
                throw IOException("Sponsored send history belongs to an unsupported network or schema")
            }
            val savedAddress = root.optString("address")
            requireAddress(savedAddress)
            if (!savedAddress.equals(address, true)) return emptyList()
            val rows = root.optJSONArray("records") ?: throw IOException("Sponsored send history has no record list")
            if (rows.length() > MAX_RECORDS) throw IOException("Sponsored send history has too many records")
            val seen = HashSet<String>()
            val result = ArrayList<SponsoredSendRecord>(rows.length())
            for (i in 0 until rows.length()) {
                val row = rows.optJSONObject(i) ?: throw IOException("Sponsored send record is invalid")
                val record = SponsoredSendRecord(
                    row.optString("transactionHash"), row.optString("sender"), row.optString("recipient"),
                    row.optString("asset"), row.optString("amount"), row.optLong("submittedAtMillis", -1L),
                    row.optString("status")
                )
                validate(record, address)
                if (seen.add(record.transactionHash.lowercase())) result.add(record)
            }
            result.sortedByDescending { it.submittedAtMillis }
        } catch (error: Exception) {
            if (error is IOException) throw error
            throw IOException("Sponsored send history could not be read safely", error)
        } finally { bytes.fill(0) }
    }

    @Synchronized
    fun addPending(address: String, record: SponsoredSendRecord) {
        val existing = read(address).toMutableList()
        validate(record, address)
        existing.removeAll { it.transactionHash.equals(record.transactionHash, true) }
        existing.add(0, record.copy(status = PENDING))
        write(address, existing.take(MAX_RECORDS))
    }

    @Synchronized
    fun updateStatus(address: String, hash: String, status: String) {
        require(hash.matches(HASH_REGEX))
        require(status in STATUSES)
        val existing = read(address).toMutableList()
        val index = existing.indexOfFirst { it.transactionHash.equals(hash, true) }
        if (index < 0) return
        existing[index] = existing[index].copy(status = status)
        write(address, existing)
    }

    private fun write(address: String, records: List<SponsoredSendRecord>) {
        requireAddress(address)
        require(records.size <= MAX_RECORDS)
        val rows = JSONArray()
        records.forEach { record ->
            validate(record, address)
            rows.put(JSONObject()
                .put("transactionHash", record.transactionHash)
                .put("sender", record.sender)
                .put("recipient", record.recipient)
                .put("asset", record.asset)
                .put("amount", record.amount)
                .put("submittedAtMillis", record.submittedAtMillis)
                .put("status", record.status))
        }
        val bytes = JSONObject().put("version", VERSION).put("chainId", CHAIN_ID)
            .put("address", address.lowercase()).put("records", rows)
            .toString().toByteArray(Charsets.UTF_8)
        if (bytes.size > MAX_BYTES) { bytes.fill(0); throw IOException("Sponsored send history exceeds the safe storage limit") }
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

    private fun validate(record: SponsoredSendRecord, address: String) {
        requireAddress(address)
        require(record.transactionHash.matches(HASH_REGEX))
        require(record.sender.matches(ADDRESS_REGEX) && record.sender.equals(address, true))
        require(record.recipient.matches(ADDRESS_REGEX))
        require(record.asset == "tBNB" || record.asset == "tFUNDB")
        require(record.amount.matches(AMOUNT_REGEX))
        require(record.submittedAtMillis > 0)
        require(record.status in STATUSES)
    }

    private fun requireAddress(address: String) {
        require(address.matches(ADDRESS_REGEX)) { "Invalid public wallet address" }
    }

    private companion object {
        const val VERSION = 1
        const val CHAIN_ID = 97
        const val MAX_RECORDS = 500
        const val MAX_BYTES = 512 * 1024
        const val PENDING = "PENDING"
        val STATUSES = setOf("PENDING", "CONFIRMED", "REVERTED")
        val ADDRESS_REGEX = Regex("^0x[0-9a-fA-F]{40}$")
        val HASH_REGEX = Regex("^0x[0-9a-fA-F]{64}$")
        val AMOUNT_REGEX = Regex("^(0|[1-9][0-9]{0,59})(\\.[0-9]{1,18})?$")
        fun fileName(address: String): String {
            require(address.matches(ADDRESS_REGEX))
            return "fundb-sponsored-sends-${address.removePrefix("0x").lowercase()}.json"
        }
    }
}
