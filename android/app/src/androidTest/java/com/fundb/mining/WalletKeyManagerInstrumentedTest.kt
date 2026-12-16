package com.fundb.mining

import androidx.test.core.app.ApplicationProvider
import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import wallet.core.jni.Mnemonic

/** Exercises real Trust Wallet Core BIP-39 generation, BSC-compatible derivation and encrypted persistence. */
@RunWith(AndroidJUnit4::class)
class WalletKeyManagerInstrumentedTest {
    private lateinit var context: Context
    private lateinit var vault: EncryptedSeedVault

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        vault = EncryptedSeedVault(context)
        vault.delete()
    }

    @After
    fun tearDown() {
        vault.delete()
    }

    @Test
    fun generatedWalletCanBeBackedUpAndRestoredToSameBscAddress() {
        val prepared = NativeWalletCore.create(context)
        assertTrueMnemonic(prepared.recoveryPhrase)
        assertBscAddress(prepared.address)
        assertEquals(null, NativeWalletCore.addressForSavedWallet(context))

        val savedAddress = NativeWalletCore.save(context, prepared.recoveryPhrase)
        assertEquals(prepared.address.lowercase(), savedAddress.lowercase())
        assertEquals(prepared.address.lowercase(), NativeWalletCore.addressForSavedWallet(context)?.lowercase())
    }

    @Test
    fun importedRecoveryPhraseDerivesAndPersistsSameAddress() {
        // Public Trust Wallet Core test fixture only; never a user's wallet phrase.
        val fixture = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val expected = NativeWalletCore.validateAndDeriveAddress(fixture)
        val saved = NativeWalletCore.save(context, fixture)
        assertEquals(expected.lowercase(), saved.lowercase())
        assertEquals(expected.lowercase(), NativeWalletCore.addressForSavedWallet(context)?.lowercase())
    }

    @Test
    fun invalidRecoveryPhraseIsRejectedWithoutSavingAnything() {
        assertThrows(IllegalArgumentException::class.java) {
            NativeWalletCore.validateAndDeriveAddress("not a valid wallet recovery phrase")
        }
        assertFalse(vault.load() != null)
    }

    private fun assertTrueMnemonic(phrase: String) {
        assertNotNull(phrase)
        org.junit.Assert.assertTrue(Mnemonic.isValid(phrase))
    }

    private fun assertBscAddress(address: String) {
        org.junit.Assert.assertTrue(address.matches(Regex("^0x[0-9a-fA-F]{40}$")))
    }
}
