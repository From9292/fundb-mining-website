package com.fundb.mining

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import wallet.core.jni.Mnemonic

/** Exercises the native wallet API with synthetic/public BIP-39 test material only. */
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
        assertNotNull(prepared.recoveryPhrase)
        assertTrue(Mnemonic.isValid(prepared.recoveryPhrase))
        assertBscAddress(prepared.address)
        assertEquals(null, NativeWalletCore.addressForSavedWallet(context))

        NativeWalletCore.save(context, prepared.recoveryPhrase)
        val restored = NativeWalletCore.addressForSavedWallet(context)
        assertEquals(prepared.address.lowercase(), restored?.lowercase())
    }

    @Test
    fun importedRecoveryPhraseDerivesAndPersistsSameAddress() {
        // Public Trust Wallet Core test fixture; never a user's wallet phrase.
        val fixture = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val expected = NativeWalletCore.validateAndDeriveAddress(fixture)
        NativeWalletCore.save(context, fixture)
        val restored = NativeWalletCore.addressForSavedWallet(context)
        assertEquals(expected.lowercase(), restored?.lowercase())
    }

    @Test
    fun invalidRecoveryPhraseIsRejectedWithoutSavingAnything() {
        assertThrows(IllegalArgumentException::class.java) {
            NativeWalletCore.validateAndDeriveAddress("not a valid wallet recovery phrase")
        }
        assertFalse(vault.load() != null)
    }

    private fun assertBscAddress(address: String) {
        org.junit.Assert.assertTrue(address.matches(Regex("^0x[0-9a-fA-F]{40}$")))
    }
}
