package com.fundb.mining

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Native-only encrypted storage primitive for a future wallet recovery secret.
 *
 * This class is deliberately not connected to the WebView or any UI. It does
 * not generate mnemonics, derive addresses, sign transactions, or send data
 * to a server. Callers must keep plaintext short-lived and zero their input
 * and returned byte arrays when finished.
 */
internal class EncryptedSeedVault(context: Context, profileId: String = "primary") {
    init { require(profileId.matches(Regex("^[a-z0-9_-]{1,40}$"))) }
    private val suffix = profileId.takeIf { it != "primary" }?.let { "-$it" } ?: ""
    private val file = AtomicFile(File(context.noBackupFilesDir, FILE_NAME.removeSuffix(".bin") + suffix + ".bin"))
    private val keyAlias = KEY_ALIAS + suffix
    private val aad = if (profileId == "primary") AAD else (AAD.toString(Charsets.UTF_8) + ":" + profileId).toByteArray(Charsets.UTF_8)

    @Synchronized
    fun hasStoredSecret(): Boolean = file.baseFile.isFile

    @Synchronized
    @Throws(Exception::class)
    fun store(secret: ByteArray) {
        require(secret.isNotEmpty()) { "Secret cannot be empty" }
        require(secret.size <= MAX_SECRET_BYTES) { "Secret is too large" }

        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        cipher.updateAAD(aad)
        val encrypted = cipher.doFinal(secret)
        val iv = cipher.iv
        require(iv.size == GCM_IV_BYTES) { "Unexpected AES-GCM IV size" }

        val envelope = ByteBuffer.allocate(HEADER_BYTES + iv.size + encrypted.size)
            .put(MAGIC)
            .put(VERSION)
            .put(iv.size.toByte())
            .put(iv)
            .put(encrypted)
            .array()

        var output: java.io.FileOutputStream? = null
        try {
            output = file.startWrite()
            output.write(envelope)
            output.fd.sync()
            file.finishWrite(output)
        } catch (error: Exception) {
            if (output != null) file.failWrite(output)
            throw error
        } finally {
            encrypted.fill(0)
            envelope.fill(0)
        }
    }

    /**
     * Returns plaintext to native caller memory only. Caller MUST zero the
     * returned byte array after use. Authentication failures are not ignored.
     */
    @Synchronized
    @Throws(Exception::class)
    fun load(): ByteArray? {
        if (!file.baseFile.exists()) return null
        val envelope = file.openRead().use { input -> readEnvelopeBounded(input) }
        try {
            if (envelope.size < HEADER_BYTES + GCM_IV_BYTES + GCM_TAG_BYTES) {
                throw IOException("Wallet secret envelope is truncated")
            }
            val buffer = ByteBuffer.wrap(envelope)
            val magic = ByteArray(MAGIC.size).also(buffer::get)
            if (!magic.contentEquals(MAGIC)) throw IOException("Unknown wallet secret format")
            val version = buffer.get()
            if (version != VERSION) throw IOException("Unsupported wallet secret version")
            val ivLength = buffer.get().toInt() and 0xff
            if (ivLength != GCM_IV_BYTES || buffer.remaining() <= ivLength + GCM_TAG_BYTES) {
                throw IOException("Invalid wallet secret envelope")
            }
            val iv = ByteArray(ivLength).also(buffer::get)
            val encrypted = ByteArray(buffer.remaining()).also(buffer::get)
            try {
                val cipher = Cipher.getInstance(TRANSFORMATION)
                cipher.init(Cipher.DECRYPT_MODE, getExistingKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
                cipher.updateAAD(aad)
                return cipher.doFinal(encrypted)
            } finally {
                iv.fill(0)
                encrypted.fill(0)
            }
        } finally {
            envelope.fill(0)
        }
    }

    /** Removes the encrypted file and its non-exportable Android Keystore key. */
    @Synchronized
    fun delete() {
        file.delete()
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        if (keyStore.containsAlias(keyAlias)) keyStore.deleteEntry(keyAlias)
    }

    /** Reads only the maximum valid envelope size plus one byte to detect overflow. */
    private fun readEnvelopeBounded(input: java.io.InputStream): ByteArray {
        val buffer = ByteArray(MAX_ENVELOPE_BYTES + 1)
        try {
            var total = 0
            while (total < buffer.size) {
                val count = input.read(buffer, total, buffer.size - total)
                if (count < 0) break
                if (count == 0) continue
                total += count
            }
            if (total > MAX_ENVELOPE_BYTES) {
                throw IOException("Wallet secret envelope exceeds the maximum size")
            }
            return buffer.copyOf(total)
        } finally {
            buffer.fill(0)
        }
    }

    private fun getOrCreateKey(): SecretKey {
        val existing = getExistingKeyOrNull()
        if (existing != null) return existing

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(
                keyAlias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build()
        )
        return generator.generateKey()
    }

    private fun getExistingKey(): SecretKey =
        getExistingKeyOrNull() ?: throw IllegalStateException("Wallet encryption key is missing")

    private fun getExistingKeyOrNull(): SecretKey? {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        return keyStore.getKey(keyAlias, null) as? SecretKey
    }

    private companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val KEY_ALIAS = "fundb.wallet.seed.aes.v1"
        const val FILE_NAME = "fundb-wallet-secret-v1.bin"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val VERSION: Byte = 1
        const val GCM_IV_BYTES = 12
        const val GCM_TAG_BITS = 128
        const val GCM_TAG_BYTES = 16
        const val MAX_SECRET_BYTES = 4096
        const val HEADER_BYTES = 6
        const val MAX_ENVELOPE_BYTES = HEADER_BYTES + GCM_IV_BYTES + MAX_SECRET_BYTES + GCM_TAG_BYTES
        val MAGIC = byteArrayOf(0x46, 0x42, 0x57, 0x4c) // "FBWL"
        val AAD = "FundB native wallet secret v1".toByteArray(Charsets.UTF_8)
    }
}
