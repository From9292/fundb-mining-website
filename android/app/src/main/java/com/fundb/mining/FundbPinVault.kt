package com.fundb.mining

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import java.security.MessageDigest

/**
 * App-level six-digit PIN verifier. The PIN is never persisted: only a domain-separated
 * HMAC is stored, keyed by a non-exportable Android Keystore HMAC key.
 *
 * This is an additional local access gate, not a replacement for the wallet password.
 * Wallet signing continues to require password-vault authentication.
 */
internal class FundbPinVault(
    context: Context,
    private val namespace: String = "default"
) {
    private val appContext = context.applicationContext
    private val preferences = appContext.getSharedPreferences("fundb_wallet_pin_v1_$namespace", Context.MODE_PRIVATE)
    private val keyAlias = "fundb_wallet_pin_hmac_v1_$namespace"

    init {
        require(namespace.matches(Regex("[a-zA-Z0-9_-]{1,40}"))) { "Invalid PIN vault namespace" }
    }

    fun isConfigured(): Boolean = preferences.contains(KEY_VERIFIER)

    @Synchronized
    fun setPin(pin: CharArray) {
        try {
            validatePin(pin)
            val key = getOrCreateKey()
            val verifier = calculateVerifier(key, pin)
            try {
                check(preferences.edit()
                    .putString(KEY_VERIFIER, verifier.joinToString("") { "%02x".format(it.toInt() and 0xff) })
                    .putInt(KEY_FAILURES, 0)
                    .putLong(KEY_LOCK_UNTIL, 0L)
                    .commit()) { "Could not safely save the FundB PIN verifier" }
            } finally {
                verifier.fill(0)
            }
        } finally {
            pin.fill(0.toChar())
        }
    }

    @Synchronized
    fun verify(pin: CharArray): Boolean {
        try {
            validatePin(pin)
            val verifierHex = preferences.getString(KEY_VERIFIER, null)
                ?: throw IllegalStateException("FundB PIN has not been configured")
            val lockUntil = preferences.getLong(KEY_LOCK_UNTIL, 0L)
            val now = System.currentTimeMillis()
            check(now >= lockUntil) { "PIN temporarily locked. Please wait before trying again." }
            val key = getExistingKey()
                ?: throw IllegalStateException("FundB PIN security key is unavailable. Use wallet-password recovery to reset the PIN.")
            val candidate = calculateVerifier(key, pin)
            val expected = hexToBytes(verifierHex)
            val matches = try { MessageDigest.isEqual(candidate, expected) }
            finally { candidate.fill(0); expected.fill(0) }
            if (matches) {
                preferences.edit().putInt(KEY_FAILURES, 0).putLong(KEY_LOCK_UNTIL, 0L).commit()
                return true
            }
            val failures = preferences.getInt(KEY_FAILURES, 0) + 1
            val delaySeconds = if (failures < MAX_FAILURES) 0L else 30L * (1L shl (failures - MAX_FAILURES).coerceAtMost(6))
            preferences.edit()
                .putInt(KEY_FAILURES, failures)
                .putLong(KEY_LOCK_UNTIL, if (delaySeconds == 0L) 0L else now + delaySeconds * 1000L)
                .commit()
            return false
        } finally {
            pin.fill(0.toChar())
        }
    }

    /** Isolated instrumentation namespace cleanup; production namespace cannot be cleared through this API. */
    @Synchronized
    fun clearForTesting() {
        check(namespace != "default") { "Production FundB PIN storage cannot be cleared by test helpers" }
        val store = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        store.deleteEntry(keyAlias)
        check(preferences.edit().clear().commit()) { "Could not clear isolated test PIN preferences" }
    }

    private fun getOrCreateKey(): SecretKey {
        getExistingKey()?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, ANDROID_KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(
                keyAlias,
                KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY
            ).setDigests(KeyProperties.DIGEST_SHA256).build()
        )
        return generator.generateKey()
    }

    private fun getExistingKey(): SecretKey? {
        val store = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        return (store.getEntry(keyAlias, null) as? KeyStore.SecretKeyEntry)?.secretKey
    }

    private fun calculateVerifier(key: SecretKey, pin: CharArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(key)
        val prefix = "FundB native wallet PIN v1:".toByteArray(Charsets.UTF_8)
        val pinBytes = ByteArray(pin.size) { pin[it].code.toByte() }
        return try {
            mac.update(prefix)
            mac.doFinal(pinBytes)
        } finally {
            prefix.fill(0)
            pinBytes.fill(0)
        }
    }

    private fun validatePin(pin: CharArray) {
        require(pin.size == PIN_LENGTH && pin.all { it in '0'..'9' }) {
            "FundB PIN must contain exactly six digits"
        }
    }

    private fun hexToBytes(value: String): ByteArray {
        require(value.length == 64 && value.all { it in "0123456789abcdef" }) {
            "Stored FundB PIN verifier is invalid"
        }
        return ByteArray(32) { index ->
            value.substring(index * 2, index * 2 + 2).toInt(16).toByte()
        }
    }

    private companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val KEY_VERIFIER = "verifier"
        const val KEY_FAILURES = "failures"
        const val KEY_LOCK_UNTIL = "lock_until"
        const val PIN_LENGTH = 6
        const val MAX_FAILURES = 5
    }
}
