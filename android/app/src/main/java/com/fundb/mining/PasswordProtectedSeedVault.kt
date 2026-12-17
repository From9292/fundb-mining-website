package com.fundb.mining

import android.content.Context
import android.util.AtomicFile
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/**
 * Password-derived AES-256-GCM vault for the wallet recovery phrase.
 * The password is never persisted. The salt and authenticated ciphertext are
 * stored in an AtomicFile under noBackupFilesDir.
 */
internal class PasswordProtectedSeedVault(context: Context) {
    private val file = AtomicFile(File(context.noBackupFilesDir, FILE_NAME))

    @Synchronized fun exists(): Boolean = file.baseFile.isFile

    @Synchronized
    @Throws(Exception::class)
    fun store(secret: ByteArray, password: CharArray) {
        require(secret.isNotEmpty()) { "Secret cannot be empty" }
        require(secret.size <= MAX_SECRET_BYTES) { "Secret is too large" }
        validatePassword(password)
        val salt = ByteArray(SALT_BYTES).also(random::nextBytes)
        val iv = ByteArray(IV_BYTES).also(random::nextBytes)
        val key = deriveKey(password, salt)
        val encrypted = try {
            Cipher.getInstance(TRANSFORMATION).run {
                init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv))
                updateAAD(AAD)
                doFinal(secret)
            }
        } finally { key.fill(0) }
        val envelope = ByteBuffer.allocate(HEADER_BYTES + salt.size + iv.size + encrypted.size)
            .put(MAGIC).put(VERSION).put(salt.size.toByte()).put(iv.size.toByte())
            .put(salt).put(iv).put(encrypted).array()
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
            salt.fill(0); iv.fill(0); encrypted.fill(0); envelope.fill(0)
        }
    }

    @Synchronized
    @Throws(Exception::class)
    fun load(password: CharArray): ByteArray {
        validatePassword(password)
        val envelope = file.openRead().use { input ->
            val bytes = input.readBytesBounded(MAX_ENVELOPE_BYTES)
            bytes
        }
        try {
            if (envelope.size < HEADER_BYTES + SALT_BYTES + IV_BYTES + TAG_BYTES) {
                throw IOException("Wallet password envelope is truncated")
            }
            val buffer = ByteBuffer.wrap(envelope)
            val magic = ByteArray(MAGIC.size).also(buffer::get)
            if (!magic.contentEquals(MAGIC)) throw IOException("Unknown wallet password envelope")
            if (buffer.get() != VERSION) throw IOException("Unsupported wallet password envelope version")
            val saltLength = buffer.get().toInt() and 0xff
            val ivLength = buffer.get().toInt() and 0xff
            if (saltLength != SALT_BYTES || ivLength != IV_BYTES ||
                buffer.remaining() <= saltLength + ivLength + TAG_BYTES) {
                throw IOException("Invalid wallet password envelope")
            }
            val salt = ByteArray(saltLength).also(buffer::get)
            val iv = ByteArray(ivLength).also(buffer::get)
            val encrypted = ByteArray(buffer.remaining()).also(buffer::get)
            val key = deriveKey(password, salt)
            try {
                return Cipher.getInstance(TRANSFORMATION).run {
                    init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv))
                    updateAAD(AAD)
                    doFinal(encrypted)
                }
            } finally {
                salt.fill(0); iv.fill(0); encrypted.fill(0); key.fill(0)
            }
        } finally { envelope.fill(0) }
    }

    @Synchronized fun delete() { file.delete() }

    private fun deriveKey(password: CharArray, salt: ByteArray): SecretKeySpec {
        val spec = PBEKeySpec(password, salt, PBKDF2_ITERATIONS, KEY_BITS)
        return try {
            val bytes = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
                .generateSecret(spec).encoded
            try { SecretKeySpec(bytes, "AES") } finally { bytes.fill(0) }
        } finally { spec.clearPassword() }
    }

    private fun validatePassword(password: CharArray) {
        require(password.size >= MIN_PASSWORD_CHARS) {
            "Wallet password must contain at least $MIN_PASSWORD_CHARS characters"
        }
        require(password.size <= MAX_PASSWORD_CHARS) { "Wallet password is too long" }
    }

    private fun java.io.InputStream.readBytesBounded(maxBytes: Int): ByteArray {
        val output = java.io.ByteArrayOutputStream()
        val chunk = ByteArray(1024)
        try {
            while (true) {
                val count = read(chunk)
                if (count < 0) break
                if (count == 0) continue
                if (output.size() + count > maxBytes) throw IOException("Wallet password envelope is too large")
                output.write(chunk, 0, count)
            }
            return output.toByteArray()
        } finally { chunk.fill(0) }
    }

    private companion object {
        const val FILE_NAME = "fundb-wallet-password-v2.bin"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val VERSION: Byte = 2
        const val SALT_BYTES = 16
        const val IV_BYTES = 12
        const val TAG_BITS = 128
        const val TAG_BYTES = 16
        const val KEY_BITS = 256
        const val PBKDF2_ITERATIONS = 310_000
        const val MIN_PASSWORD_CHARS = 12
        const val MAX_PASSWORD_CHARS = 128
        const val MAX_SECRET_BYTES = 4096
        const val HEADER_BYTES = 6
        const val MAX_ENVELOPE_BYTES = HEADER_BYTES + SALT_BYTES + IV_BYTES + MAX_SECRET_BYTES + TAG_BYTES
        val MAGIC = byteArrayOf(0x46, 0x42, 0x57, 0x50) // "FBWP"
        val AAD = "FundB wallet password vault v2".toByteArray(Charsets.UTF_8)
        val random = SecureRandom()
    }
}
