package com.fundb.mining

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class WalletProfileStoreInstrumentedTest {
    @Test
    fun profilesCanBeCreatedSelectedAndRenamedWithoutChangingPrimaryIdentity() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val prefs = context.getSharedPreferences("fundb_wallet_profiles_v1", Context.MODE_PRIVATE)
        prefs.edit().clear().commit()
        try {
            val store = WalletProfileStore(context)
            assertEquals("primary", store.activeId())
            val primary = store.profiles().first()
            assertEquals("primary", primary.id)
            val secondary = store.create("Savings wallet")
            assertNotEquals(primary.id, secondary.id)
            assertEquals(secondary.id, store.activeId())
            store.rename(secondary.id, "Travel wallet")
            assertEquals("Travel wallet", store.profiles().first { it.id == secondary.id }.name)
            store.select(primary.id)
            assertEquals(primary.id, store.activeId())
            assertTrue(store.profiles().any { it.id == secondary.id })
        } finally {
            prefs.edit().clear().commit()
        }
    }
}
