package com.fundb.mining

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.IOException
import java.math.BigInteger

@RunWith(AndroidJUnit4::class)
class FundbHistoryStoreTest {
    private val wallet = "0x1111111111111111111111111111111111111111"
    private val otherWallet = "0x2222222222222222222222222222222222222222"
    private val hash = "0x" + "a".repeat(64)

    @Test
    fun confirmedHistoryAndPaginationCursorSurviveStoreRecreation() {
        val file = newFile()
        val firstStore = FundbHistoryStore(file)
        val transfer = sampleTransfer()
        firstStore.write(wallet, listOf(transfer), BigInteger.valueOf(7_988))

        val restored = FundbHistoryStore(file).read(wallet)!!

        assertEquals(wallet, restored.address)
        assertEquals(listOf(transfer), restored.transfers)
        assertEquals(BigInteger.valueOf(7_988), restored.nextOlderEndBlock)
    }

    @Test
    fun historyIsScopedToThePublicWalletAddress() {
        val store = FundbHistoryStore(newFile())
        store.write(wallet, listOf(sampleTransfer()), null)

        assertNull(store.read(otherWallet))
    }

    @Test
    fun corruptHistoryFailsClosedWithoutBeingOverwritten() {
        val file = newFile()
        val original = "not-a-valid-history-snapshot"
        file.writeText(original, Charsets.UTF_8)

        try {
            FundbHistoryStore(file).read(wallet)
            fail("Corrupt history must not be accepted")
        } catch (_: IOException) {
            assertTrue(file.readText(Charsets.UTF_8) == original)
        }
    }

    @Test
    fun invalidTransferMetadataCannotBePersisted() {
        val invalid = sampleTransfer().copy(amount = "not-a-token-amount")
        try {
            FundbHistoryStore(newFile()).write(wallet, listOf(invalid), null)
            fail("Invalid transfer metadata must be rejected")
        } catch (_: IllegalArgumentException) {
            // Expected: invalid local history must not replace the prior snapshot.
        }
    }

    private fun sampleTransfer() = FundbTransfer(
        transactionHash = hash,
        blockNumber = BigInteger.valueOf(9_001),
        logIndex = BigInteger.valueOf(3),
        amount = "12.345678",
        incoming = true,
        confirmations = BigInteger.valueOf(12)
    )

    private fun newFile(): File {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        return File.createTempFile("fundb-history-test-", ".json", context.cacheDir).apply { delete() }
    }
}
