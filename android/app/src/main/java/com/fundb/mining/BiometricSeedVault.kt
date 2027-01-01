package com.fundb.mining

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Optional Android 11+ biometric/device-credential envelope for the existing
 * password-encrypted wallet. The password vault remains the recovery fallback;
 * this vault never replaces or deletes it.
 */
internal class BiometricSeedVault(context: Context, profileId: String = "primary") {
    init { require(profileId.matches(Regex("^[a-z0-9_-]{1,40}$"))) }
    private val suffix = profileId.takeIf { it != "primary" }?.let { "-$it" } ?: ""
    private val keyAlias = KEY_ALIAS + suffix
    private val file = AtomicFile(File(context.noBackupFilesDir, FILE_NAME.removeSuffix(".bin") + suffix + ".bin"))
    private val aad = if (profileId == "primary") AAD else (AAD.toString(Charsets.UTF_8) + ":" + profileId).toByteArray(Charsets.UTF_8)
    data class Pending internal constructor(
        val cipher: Cipher,
        internal val payload: ByteArray,
        internal val iv: ByteArray?,
        internal val encrypting: Boolean
    ) {
        fun clear() { payload.fill(0); iv?.fill(0) }
    }

    fun isAvailable(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false
        val authenticators = BiometricManager.Authenticators.BIOMETRIC_STRONG or
            BiometricManager.Authenticators.DEVICE_CREDENTIAL
        return BiometricManager.from(context).canAuthenticate(authenticators) ==
            BiometricManager.BIOMETRIC_SUCCESS
    }

    @Synchronized fun exists(): Boolean = file.baseFile.isFile

    @Synchronized
    fun prepareEncryption(secret: ByteArray): Pending {
        require(Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            "Biometric wallet unlock requires Android 11 or newer; use the wallet password on this device"
        }
        require(secret.isNotEmpty() && secret.size <= MAX_SECRET_BYTES)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        cipher.updateAAD(aad)
        return Pending(cipher, secret.copyOf(), cipher.iv.copyOf(), true)
    }

    @Synchronized
    fun prepareDecryption(): Pending {
        require(Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            "Biometric wallet unlock requires Android 11 or newer; use the wallet password on this device"
        }
        val envelope = file.openRead().use { it.readBytesBounded(MAX_ENVELOPE_BYTES) }
        try {
            if (envelope.size < HEADER_BYTES + IV_BYTES + TAG_BYTES) {
                throw IOException("Biometric wallet envelope is truncated")
            }
            val buffer = ByteBuffer.wrap(envelope)
            val magic = ByteArray(MAGIC.size).also(buffer::get)
            if (!magic.contentEquals(MAGIC) || buffer.get() != VERSION) {
                throw IOException("Unsupported biometric wallet envelope")
            }
            val ivLength = buffer.get().toInt() and 0xff
            if (ivLength != IV_BYTES || buffer.remaining() <= ivLength + TAG_BYTES) {
                throw IOException("Invalid biometric wallet envelope")
            }
            val iv = ByteArray(ivLength).also(buffer::get)
            val encrypted = ByteArray(buffer.remaining()).also(buffer::get)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, getExistingKey(), GCMParameterSpec(TAG_BITS, iv))
            cipher.updateAAD(aad)
            return Pending(cipher, encrypted, iv, false)
        } finally { envelope.fill(0) }
    }

    @Synchronized
    fun complete(pending: Pending, authenticatedCipher: Cipher): ByteArray {
        require(authenticatedCipher.algorithm == TRANSFORMATION)
        if (!pending.encrypting) {
            return try { authenticatedCipher.doFinal(pending.payload) }
            finally { pending.clear() }
        }
        val encrypted = authenticatedCipher.doFinal(pending.payload)
        val iv = pending.iv ?: throw IllegalStateException("Biometric encryption IV is missing")
        val envelope = ByteBuffer.allocate(HEADER_BYTES + iv.size + encrypted.size)
            .put(MAGIC).put(VERSION).put(iv.size.toByte()).put(iv).put(encrypted).array()
        var output: java.io.FileOutputStream? = null
        try {
            output = file.startWrite()
            output.write(envelope)
            output.fd.sync()
            file.finishWrite(output)
            return ByteArray(0)
        } catch (error: Exception) {
            if (output != null) file.failWrite(output)
            throw error
        } finally {
            pending.clear()
            encrypted.fill(0)
            envelope.fill(0)
        }
    }

    @Synchronized
    fun delete() {
        file.delete()
        val store = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        if (store.containsAlias(keyAlias)) store.deleteEntry(keyAlias)
    }

    private fun getOrCreateKey(): SecretKey {
        getExistingKeyOrNull()?.let { return it }
        val authenticators = KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL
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
                .setUserAuthenticationRequired(true)
                .setUserAuthenticationParameters(0, authenticators)
                .build()
        )
        return generator.generateKey()
    }

    private fun getExistingKey(): SecretKey =
        getExistingKeyOrNull() ?: throw IllegalStateException("Biometric wallet key is unavailable")

    private fun getExistingKeyOrNull(): SecretKey? {
        val store = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        return store.getKey(keyAlias, null) as? SecretKey
    }

    private fun java.io.InputStream.readBytesBounded(maxBytes: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val chunk = ByteArray(1024)
        try {
            while (true) {
                val count = read(chunk)
                if (count < 0) break
                if (count == 0) continue
                if (out.size() + count > maxBytes) throw IOException("Biometric wallet envelope is too large")
                out.write(chunk, 0, count)
            }
            return out.toByteArray()
        } finally { chunk.fill(0) }
    }

    private companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val KEY_ALIAS = "fundb.wallet.seed.biometric.v1"
        const val FILE_NAME = "fundb-wallet-biometric-v1.bin"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val VERSION: Byte = 1
        const val IV_BYTES = 12
        const val TAG_BITS = 128
        const val TAG_BYTES = 16
        const val MAX_SECRET_BYTES = 4096
        const val HEADER_BYTES = 6
        const val MAX_ENVELOPE_BYTES = HEADER_BYTES + IV_BYTES + MAX_SECRET_BYTES + TAG_BYTES
        val MAGIC = byteArrayOf(0x46, 0x42, 0x42, 0x49) // FBBI
        val AAD = "FundB biometric wallet envelope v1".toByteArray(Charsets.UTF_8)
    }
}
