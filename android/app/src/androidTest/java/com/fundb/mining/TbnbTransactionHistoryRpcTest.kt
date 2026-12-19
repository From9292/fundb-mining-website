package com.fundb.mining

import androidx.test.ext.junit.runners.AndroidJUnit4
import java.math.BigInteger
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class TbnbTransactionHistoryRpcTest {
    private val wallet = "0x1111111111111111111111111111111111111111"
    private val other = "0x2222222222222222222222222222222222222222"
    private val incomingHash = "0x" + "a".repeat(64)
    private val failedHash = "0x" + "b".repeat(64)

    @Test
    fun parserReportsConfirmedIncomingAndFailedOutgoingWithActualGasFees() {
        val txs = JSONArray()
            .put(JSONObject()
                .put("hash", incomingHash)
                .put("from", other)
                .put("to", wallet)
                .put("value", "0xde0b6b3a7640000")
                .put("gasPrice", "0x3b9aca00"))
            .put(JSONObject()
                .put("hash", failedHash)
                .put("from", wallet)
                .put("to", other)
                .put("value", "0x1bc16d674ec80000")
                .put("gasPrice", "0x3b9aca00"))
        val receipts = mapOf(
            incomingHash to JSONObject()
                .put("status", "0x1")
                .put("gasUsed", "0x5208")
                .put("effectiveGasPrice", "0x3b9aca00"),
            failedHash to JSONObject()
                .put("status", "0x0")
                .put("gasUsed", "0x5208")
                .put("effectiveGasPrice", "0x3b9aca00")
        )

        val rows = TbnbTransactionHistoryRpc.parseTransactions(
            wallet, BigInteger.valueOf(900), BigInteger.valueOf(1_800_000_000), txs, receipts
        )

        assertEquals(2, rows.size)
        assertEquals("Received", rows[0].direction)
        assertEquals("CONFIRMED", rows[0].status)
        assertEquals("1.000000", rows[0].amount)
        assertEquals("0.000021", rows[0].gasFee)
        assertEquals("Sent", rows[1].direction)
        assertEquals("FAILED", rows[1].status)
        assertEquals("0.000000", rows[1].amount)
        assertEquals("0.000021", rows[1].gasFee)
    }

    @Test
    fun parserRejectsMatchingTransactionsWithoutVerifiableReceipts() {
        val tx = JSONObject()
            .put("hash", incomingHash)
            .put("from", other)
            .put("to", wallet)
            .put("value", "0x1")
            .put("gasPrice", "0x1")
        assertThrows(IllegalArgumentException::class.java) {
            TbnbTransactionHistoryRpc.parseTransactions(
                wallet, BigInteger.ONE, BigInteger.ONE, JSONArray().put(tx), emptyMap()
            )
        }
    }

    @Test
    fun formatterRejectsNegativeNativeAmounts() {
        assertThrows(IllegalArgumentException::class.java) {
            TbnbTransactionHistoryRpc.formatTbnb(BigInteger.valueOf(-1))
        }
    }
}
