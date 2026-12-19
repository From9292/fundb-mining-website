package com.fundb.mining

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Password-vault tests use synthetic bytes only, never real recovery material. */
@RunWith(AndroidJUnit4::class)
class PasswordProtectedSeedVaultInstrumentedTest {
    private lateinit var vault: PasswordProtectedSeedVault
    private lateinit var backingFile: File

    @Before fun setUp() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        vault = PasswordProtectedSeedVault(context)
        backingFile = File(context.noBackupFilesDir, "fundb-wallet-password-v2.bin")
        vault.delete()
    }

    @After fun tearDown() { vault.delete() }

    @Test fun passwordEncryptsAndDecryptsWithoutPersistingPlaintext() {
        val secret = "synthetic-wallet-vault-fixture".toByteArray(Charsets.UTF_8)
        try {
            vault.store(secret, TEST_PASSWORD.toCharArray())
            assertTrue(vault.exists())
            val ciphertext = backingFile.readBytes()
            assertFalse(ciphertext.containsSequence(secret))
            val recovered = vault.load(TEST_PASSWORD.toCharArray())
            assertArrayEquals(secret, recovered)
            recovered.fill(0)
            ciphertext.fill(0)
        } finally { secret.fill(0) }
    }

    @Test fun incorrectPasswordCannotDecryptWalletSecret() {
        val secret = "password-check-fixture".toByteArray(Charsets.UTF_8)
        try {
            vault.store(secret, TEST_PASSWORD.toCharArray())
            assertThrows(Exception::class.java) {
                vault.load("incorrect-password".toCharArray())
            }
        } finally { secret.fill(0) }
    }

    @Test fun modifiedCiphertextFailsAuthentication() {
        val secret = "tamper-check-fixture".toByteArray(Charsets.UTF_8)
        try {
            vault.store(secret, TEST_PASSWORD.toCharArray())
            val envelope = backingFile.readBytes()
            envelope[envelope.lastIndex] = (envelope.last().toInt() xor 1).toByte()
            backingFile.writeBytes(envelope)
            assertThrows(Exception::class.java) {
                vault.load(TEST_PASSWORD.toCharArray())
            }
            envelope.fill(0)
        } finally { secret.fill(0) }
    }

    @Test fun weakPasswordAndInvalidSecretAreRejected() {
        assertThrows(IllegalArgumentException::class.java) {
            vault.store("secret".toByteArray(), "short".toCharArray())
        }
        assertThrows(IllegalArgumentException::class.java) {
            vault.store(ByteArray(0), TEST_PASSWORD.toCharArray())
        }
        assertFalse(vault.exists())
    }

    private fun ByteArray.containsSequence(needle: ByteArray): Boolean {
        if (needle.isEmpty() || needle.size > size) return false
        return (0..(size - needle.size)).any { start ->
            needle.indices.all { offset -> this[start + offset] == needle[offset] }
        }
    }

    private companion object { const val TEST_PASSWORD = "test-only-wallet-passphrase-2026" }
}
