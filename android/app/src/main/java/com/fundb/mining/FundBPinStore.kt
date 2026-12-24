package com.fundb.mining

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.nio.ByteBuffer
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec

/**
 * Optional six-digit app-unlock PIN. The verifier is PBKDF2-derived and then
 * wrapped by a device-bound Android Keystore AES-GCM key. The PIN never
 * unlocks/signs with the seed: transaction signing still requires the wallet
 * password. Failed attempts are rate-limited and persisted.
 */
internal class FundBPinStore(context: Context, profileId: String = "primary") {
    init { require(profileId.matches(Regex("^[a-z0-9_-]{1,40}$"))) }
    private val suffix = profileId.takeIf { it != "primary" }?.let { "_$it" } ?: ""
    private val prefs = context.applicationContext.getSharedPreferences(PREFS + suffix, Context.MODE_PRIVATE)
    private val keyAlias = KEY_ALIAS + suffix
    private val random = SecureRandom()

    @Synchronized fun isConfigured(): Boolean = prefs.contains(ENVELOPE)

    @Synchronized
    fun set(pin: CharArray) {
        try {
            require(pin.size == PIN_LENGTH && pin.all { it in '0'..'9' }) { "FundB PIN must contain exactly six digits" }
            val salt = ByteArray(SALT_BYTES).also(random::nextBytes)
            try {
                val verifier = derive(pin, salt)
                try {
                    val payload = ByteBuffer.allocate(SALT_BYTES + verifier.size).put(salt).put(verifier).array()
                    try {
                        val cipher = Cipher.getInstance(TRANSFORMATION)
                        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
                        val encrypted = cipher.doFinal(payload)
                        val envelope = ByteBuffer.allocate(cipher.iv.size + encrypted.size).put(cipher.iv).put(encrypted).array()
                        try {
                            val encoded = Base64.encodeToString(envelope, Base64.NO_WRAP)
                            check(prefs.edit().putString(ENVELOPE, encoded).putInt(FAILURES, 0).putLong(LOCKED_UNTIL, 0L).commit()) {
                                "FundB PIN could not be saved securely"
                            }
                        } finally { envelope.fill(0); encrypted.fill(0) }
                    } finally { payload.fill(0) }
                } finally { verifier.fill(0) }
            } finally { salt.fill(0) }
        } finally { pin.fill(0.toChar()) }
    }

    @Synchronized
    fun verify(pin: CharArray): Boolean {
        if (!isConfigured()) { pin.fill(0.toChar()); return false }
        val now = System.currentTimeMillis()
        val lockedUntil = prefs.getLong(LOCKED_UNTIL, 0L)
        if (now < lockedUntil) { pin.fill(0.toChar()); throw IllegalStateException("Too many incorrect PIN attempts. Try again in ${((lockedUntil - now + 999) / 1000).coerceAtLeast(1)} seconds.") }
        if (pin.size != PIN_LENGTH || pin.any { it !in '0'..'9' }) {
            pin.fill(0.toChar())
            recordFailure()
            return false
        }
        val encoded = prefs.getString(ENVELOPE, null) ?: run { pin.fill(0.toChar()); return false }
        val envelope = try { Base64.decode(encoded, Base64.NO_WRAP) } catch (_: Exception) {
            pin.fill(0.toChar()); throw IllegalStateException("FundB PIN data is damaged; unlock with your wallet password")
        }
        try {
            require(envelope.size > IV_BYTES + TAG_BYTES) { "FundB PIN data is invalid" }
            val iv = envelope.copyOfRange(0, IV_BYTES)
            val encrypted = envelope.copyOfRange(IV_BYTES, envelope.size)
            val payload = try {
                Cipher.getInstance(TRANSFORMATION).run {
                    init(Cipher.DECRYPT_MODE, getExistingKey(), GCMParameterSpec(TAG_BITS, iv))
                    doFinal(encrypted)
                }
            } finally { iv.fill(0); encrypted.fill(0) }
            try {
                require(payload.size == SALT_BYTES + HASH_BYTES) { "FundB PIN data is invalid" }
                val salt = payload.copyOfRange(0, SALT_BYTES)
                val expected = payload.copyOfRange(SALT_BYTES, payload.size)
                val actual = try { derive(pin, salt) } finally { salt.fill(0) }
                val matches = try { MessageDigest.isEqual(expected, actual) } finally { expected.fill(0); actual.fill(0) }
                if (matches) {
                    prefs.edit().putInt(FAILURES, 0).putLong(LOCKED_UNTIL, 0L).apply()
                } else recordFailure()
                return matches
            } finally { payload.fill(0) }
        } finally { envelope.fill(0); pin.fill(0.toChar()) }
    }

    @Synchronized fun clear() {
        prefs.edit().remove(ENVELOPE).remove(FAILURES).remove(LOCKED_UNTIL).commit()
    }

    private fun recordFailure() {
        val failures = prefs.getInt(FAILURES, 0) + 1
        val editor = prefs.edit().putInt(FAILURES, failures)
        if (failures >= MAX_FAILURES) editor.putLong(LOCKED_UNTIL, System.currentTimeMillis() + LOCKOUT_MS)
        check(editor.commit()) { "PIN security state could not be saved" }
    }

    private fun derive(pin: CharArray, salt: ByteArray): ByteArray {
        val spec = PBEKeySpec(pin, salt, PBKDF2_ITERATIONS, HASH_BYTES * 8)
        return try { SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded }
        finally { spec.clearPassword() }
    }

    private fun getExistingKey(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        return store.getKey(keyAlias, null) as? SecretKey
            ?: throw IllegalStateException("FundB PIN device key is unavailable; use your wallet password")
    }

    private fun getOrCreateKey(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(
            keyAlias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build())
        return generator.generateKey()
    }

    private companion object {
        const val PREFS = "fundb_wallet_pin_v1"
        const val ENVELOPE = "encrypted_verifier"
        const val FAILURES = "failed_attempts"
        const val LOCKED_UNTIL = "locked_until"
        const val KEY_ALIAS = "fundb.wallet.pin.verifier.v1"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val PIN_LENGTH = 6
        const val SALT_BYTES = 16
        const val HASH_BYTES = 32
        const val IV_BYTES = 12
        const val TAG_BYTES = 16
        const val TAG_BITS = 128
        const val PBKDF2_ITERATIONS = 210_000
        const val MAX_FAILURES = 5
        const val LOCKOUT_MS = 60_000L
    }
}
