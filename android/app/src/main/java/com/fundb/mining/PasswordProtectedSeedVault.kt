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
internal class PasswordProtectedSeedVault(context: Context, profileId: String = "primary") {
    init { require(profileId.matches(Regex("^[a-z0-9_-]{1,40}$"))) }
    private val suffix = profileId.takeIf { it != "primary" }?.let { "-$it" } ?: ""
    private val file = AtomicFile(File(context.noBackupFilesDir, FILE_NAME.removeSuffix(".bin") + suffix + ".bin"))
    // Keep the password envelope AAD portable so an encrypted backup can be restored
    // into a different local profile or installation. The per-profile file path and
    // independent public-address metadata keep local profiles separate.
    private val aad = AAD

    @Synchronized fun exists(): Boolean = file.baseFile.isFile

    @Synchronized
    @Throws(Exception::class)
    fun store(secret: ByteArray, password: CharArray) {
        require(secret.isNotEmpty()) { "Secret cannot be empty" }
        require(secret.size <= MAX_SECRET_BYTES) { "Secret is too large" }
        validatePassword(password)
        val salt = ByteArray(SALT_BYTES).also(random::nextBytes)
        val iv = ByteArray(IV_BYTES).also(random::nextBytes)
        val keyBytes = deriveKey(password, salt)
        val encrypted = try {
            Cipher.getInstance(TRANSFORMATION).run {
                init(Cipher.ENCRYPT_MODE, SecretKeySpec(keyBytes, "AES"), GCMParameterSpec(TAG_BITS, iv))
                updateAAD(aad)
                doFinal(secret)
            }
        } finally { keyBytes.fill(0) }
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
            val keyBytes = deriveKey(password, salt)
            try {
                return Cipher.getInstance(TRANSFORMATION).run {
                    init(Cipher.DECRYPT_MODE, SecretKeySpec(keyBytes, "AES"), GCMParameterSpec(TAG_BITS, iv))
                    updateAAD(aad)
                    doFinal(encrypted)
                }
            } finally {
                salt.fill(0); iv.fill(0); encrypted.fill(0); keyBytes.fill(0)
            }
        } finally { envelope.fill(0) }
    }

    /** Returns the already-encrypted, password-derived envelope for portable backup. */
    @Synchronized
    @Throws(Exception::class)
    fun exportEncryptedEnvelope(password: CharArray): ByteArray {
        // Authenticate before exposing the ciphertext to the caller.
        val verified = load(password)
        verified.fill(0)
        return file.openRead().use { it.readBytesBounded(MAX_ENVELOPE_BYTES) }
    }

    /** Installs a portable encrypted envelope only into an empty vault and verifies its password. */
    @Synchronized
    @Throws(Exception::class)
    fun importEncryptedEnvelope(envelope: ByteArray, password: CharArray): ByteArray {
        check(!exists()) { "A wallet is already stored on this device" }
        require(envelope.isNotEmpty() && envelope.size <= MAX_ENVELOPE_BYTES) {
            "Encrypted wallet backup has an invalid size"
        }
        var output: java.io.FileOutputStream? = null
        try {
            output = file.startWrite()
            output.write(envelope)
            output.fd.sync()
            file.finishWrite(output)
            output = null
            return load(password)
        } catch (error: Exception) {
            if (output != null) file.failWrite(output)
            // The destination was empty before this operation. Remove only the
            // unverified imported copy; the source app and source backup are untouched.
            file.delete()
            throw error
        }
    }

    @Synchronized fun delete() { file.delete() }

    private fun deriveKey(password: CharArray, salt: ByteArray): ByteArray {
        val spec = PBEKeySpec(password, salt, PBKDF2_ITERATIONS, KEY_BITS)
        return try {
            SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
                .generateSecret(spec).encoded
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
        const val PBKDF2_ITERATIONS = 600_000
        const val MIN_PASSWORD_CHARS = 12
        const val MAX_PASSWORD_CHARS = 128
        const val MAX_SECRET_BYTES = 4096
        const val HEADER_BYTES = 7
        const val MAX_ENVELOPE_BYTES = HEADER_BYTES + SALT_BYTES + IV_BYTES + MAX_SECRET_BYTES + TAG_BYTES
        val MAGIC = byteArrayOf(0x46, 0x42, 0x57, 0x50) // "FBWP"
        val AAD = "FundB wallet password vault v2".toByteArray(Charsets.UTF_8)
        val random = SecureRandom()
    }
}
