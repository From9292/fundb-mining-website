package com.fundb.mining

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Uses only newly generated synthetic test wallets; never a user's recovery phrase. */
@RunWith(AndroidJUnit4::class)
class NativeWalletCoreInstrumentedTest {
    private val context: Context = ApplicationProvider.getApplicationContext()

    @After
    fun cleanUp() {
        EncryptedSeedVault(context).delete()
    }

    @Test
    fun createsValidBscAddressAndPersistsEncryptedRecovery() {
        val generated = NativeWalletCore.create()
        assertTrue(generated.address.matches(Regex("^0x[a-fA-F0-9]{40}$")))
        assertTrue(generated.recoveryPhrase.split(" ").size == 12)

        NativeWalletCore.save(context, generated.recoveryPhrase)
        val restoredAddress = NativeWalletCore.addressForSavedWallet(context)
        assertEquals(generated.address, restoredAddress)
    }

    @Test
    fun recoveryPhraseCanBeValidatedAndDerivesSameBscAddress() {
        val generated = NativeWalletCore.create()
        val importedAddress = NativeWalletCore.validateAndDeriveAddress(
            generated.recoveryPhrase.uppercase().replace(" ", "   ")
        )
        assertEquals(generated.address, importedAddress)
    }

    @Test
    fun invalidRecoveryPhraseIsRejected() {
        org.junit.Assert.assertThrows(IllegalArgumentException::class.java) {
            NativeWalletCore.validateAndDeriveAddress("not a valid wallet phrase")
        }
    }
}
