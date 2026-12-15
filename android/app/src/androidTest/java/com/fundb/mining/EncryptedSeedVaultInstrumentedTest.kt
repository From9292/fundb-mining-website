package com.fundb.mining

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import java.io.IOException
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Runtime tests for the native encrypted-storage primitive.
 *
 * Test values are synthetic bytes, never real wallet recovery material.
 * These tests do not create wallets or enable transaction functionality.
 */
@RunWith(AndroidJUnit4::class)
class EncryptedSeedVaultInstrumentedTest {
    private lateinit var context: Context
    private lateinit var vault: EncryptedSeedVault
    private lateinit var backingFile: File

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        vault = EncryptedSeedVault(context)
        backingFile = File(context.noBackupFilesDir, "fundb-wallet-secret-v1.bin")
        vault.delete()
    }

    @After
    fun tearDown() {
        vault.delete()
    }

    @Test
    fun encryptedRoundTripDoesNotWritePlaintext() {
        val secret = "synthetic-vault-test-value".toByteArray(Charsets.UTF_8)
        try {
            vault.store(secret)
            assertTrue(backingFile.isFile)
            val ciphertext = backingFile.readBytes()
            assertFalse("Plaintext must not appear in the stored envelope",
                ciphertext.containsSequence(secret))

            val recovered = vault.load()
            assertArrayEquals(secret, recovered)
            recovered?.fill(0)
            ciphertext.fill(0)
        } finally {
            secret.fill(0)
        }
    }

    @Test
    fun emptyAndOversizedSecretsAreRejected() {
        assertThrows(IllegalArgumentException::class.java) {
            vault.store(ByteArray(0))
        }
        assertThrows(IllegalArgumentException::class.java) {
            vault.store(ByteArray(4097))
        }
        assertFalse(backingFile.exists())
    }

    @Test
    fun modifiedCiphertextFailsAuthentication() {
        val secret = "tamper-test-only".toByteArray(Charsets.UTF_8)
        try {
            vault.store(secret)
            val envelope = backingFile.readBytes()
            envelope[envelope.lastIndex] = (envelope.last().toInt() xor 0x01).toByte()
            backingFile.writeBytes(envelope)
            assertThrows(Exception::class.java) {
                vault.load()
            }
            envelope.fill(0)
        } finally {
            secret.fill(0)
        }
    }

    @Test
    fun oversizedEnvelopeIsRejectedBeforeDecryption() {
        backingFile.writeBytes(ByteArray(4131) { 0x41 })
        assertThrows(IOException::class.java) {
            vault.load()
        }
    }

    @Test
    fun deleteRemovesEncryptedFileAndKeyAccess() {
        val secret = "delete-test-only".toByteArray(Charsets.UTF_8)
        try {
            vault.store(secret)
            assertTrue(backingFile.exists())
            vault.delete()
            assertFalse(backingFile.exists())
            assertNull(vault.load())
        } finally {
            secret.fill(0)
        }
    }

    private fun ByteArray.containsSequence(needle: ByteArray): Boolean {
        if (needle.isEmpty() || needle.size > size) return false
        return (0..(size - needle.size)).any { start ->
            needle.indices.all { offset -> this[start + offset] == needle[offset] }
        }
    }
}
