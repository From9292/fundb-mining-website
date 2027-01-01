package com.fundb.mining

import android.content.Context
import android.util.AtomicFile
import java.io.File
import java.io.IOException

/** Stores only the public wallet address so recovery-phrase password resets can verify identity. */
internal class WalletAddressStore(context: Context, profileId: String = "primary") {
    init { require(profileId.matches(Regex("^[a-z0-9_-]{1,40}$"))) }
    private val suffix = profileId.takeIf { it != "primary" }?.let { "-$it" } ?: ""
    private val file = AtomicFile(File(context.noBackupFilesDir, FILE_NAME.removeSuffix(".txt") + suffix + ".txt"))

    @Synchronized fun read(): String? {
        if (!file.baseFile.isFile) return null
        val bytes = file.openRead().use { input ->
            val buffer = ByteArray(ADDRESS_BYTES + 1)
            val output = java.io.ByteArrayOutputStream()
            try {
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (count == 0) continue
                    if (output.size() + count > ADDRESS_BYTES) {
                        throw IOException("Saved wallet address metadata is oversized")
                    }
                    output.write(buffer, 0, count)
                }
                output.toByteArray()
            } finally { buffer.fill(0) }
        }
        if (bytes.size != ADDRESS_BYTES) {
            bytes.fill(0)
            throw IOException("Invalid saved wallet address metadata")
        }
        return try {
            val address = bytes.toString(Charsets.UTF_8)
            if (!address.matches(Regex("^0x[0-9a-fA-F]{40}$"))) {
                throw IOException("Saved wallet address metadata is invalid")
            }
            address
        } finally { bytes.fill(0) }
    }

    @Synchronized fun delete() { file.delete() }

    @Synchronized fun write(address: String) {
        require(address.matches(Regex("^0x[0-9a-fA-F]{40}$"))) { "Invalid public wallet address" }
        val bytes = address.toByteArray(Charsets.UTF_8)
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

    private companion object {
        const val FILE_NAME = "fundb-wallet-public-address-v1.txt"
        const val ADDRESS_BYTES = 42
    }
}
