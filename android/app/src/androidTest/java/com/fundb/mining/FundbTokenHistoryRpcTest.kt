package com.fundb.mining

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.math.BigInteger

@RunWith(AndroidJUnit4::class)
class FundbTokenHistoryRpcTest {
    private val wallet = "0x1111111111111111111111111111111111111111"
    private val other = "0x2222222222222222222222222222222222222222"
    private val contract = "0x6903a593920f9aa15d0673048a4d4eb40c5ee827"
    private val transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"

    @Test
    fun addressIsEncodedAsAnIndexedTopic() {
        assertEquals("0x" + "1".repeat(40).padStart(64, '0'), FundbTokenHistoryRpc.addressTopic(wallet))
    }

    @Test
    fun parserFindsInboundAndOutboundTransfersAndFormatsEighteenDecimals() {
        val logs = JSONArray()
            .put(log(other, wallet, 989, 1, "1000000000000000000", "a"))
            .put(log(wallet, other, 988, 2, "125000000000000000", "b"))

        val transfers = FundbTokenHistoryRpc.parseLogs(wallet, BigInteger.valueOf(1000), logs)

        assertEquals(2, transfers.size)
        assertTrue(transfers[0].incoming)
        assertEquals("1.000000", transfers[0].amount)
        assertEquals(BigInteger.valueOf(12), transfers[0].confirmations)
        assertFalse(transfers[1].incoming)
        assertEquals("0.125000", transfers[1].amount)
        assertEquals(BigInteger.valueOf(13), transfers[1].confirmations)
    }

    @Test
    fun parserRejectsUnconfirmedLogsAndIgnoresOtherContracts() {
        val unconfirmed = log(other, wallet, 990, 1, "1000000000000000000", "c")
        val confirmedButWrongContract = JSONObject(
            log(other, wallet, 989, 2, "1000000000000000000", "e").toString()
        ).put("address", "0x3333333333333333333333333333333333333333")
        val logs = JSONArray().put(unconfirmed).put(confirmedButWrongContract)

        val transfers = FundbTokenHistoryRpc.parseLogs(wallet, BigInteger.valueOf(1000), logs)

        assertTrue(transfers.isEmpty())
    }

    @Test
    fun parserDeduplicatesSameLogReturnedByBothDirectionQueries() {
        val oneLog = log(wallet, other, 989, 4, "1000000000000000000", "d")
        val logs = JSONArray().put(oneLog).put(JSONObject(oneLog.toString()))

        val transfers = FundbTokenHistoryRpc.parseLogs(wallet, BigInteger.valueOf(1000), logs)

        assertEquals(1, transfers.size)
    }


    @Test
    fun historyPagesAreBoundedAndDoNotOverlap() {
        val latest = BigInteger.valueOf(10_000)
        val newest = FundbTokenHistoryRpc.calculatePageBounds(latest)!!
        assertEquals(BigInteger.valueOf(7_989), newest.first)
        assertEquals(BigInteger.valueOf(9_988), newest.second)

        val older = FundbTokenHistoryRpc.calculatePageBounds(latest, newest.first.subtract(BigInteger.ONE))!!
        assertEquals(BigInteger.valueOf(5_989), older.first)
        assertEquals(BigInteger.valueOf(7_988), older.second)
        assertTrue(older.second < newest.first)
        assertTrue(newest.second.subtract(newest.first) < BigInteger.valueOf(2_000))
    }

    @Test
    fun historyPaginationStopsAtGenesisAndWaitsForConfirmations() {
        assertEquals(
            BigInteger.ZERO to BigInteger.valueOf(5),
            FundbTokenHistoryRpc.calculatePageBounds(BigInteger.valueOf(17))
        )
        assertEquals(null, FundbTokenHistoryRpc.calculatePageBounds(BigInteger.valueOf(11)))
    }

    private fun log(
        from: String,
        to: String,
        block: Int,
        index: Int,
        amount: String,
        hashChar: String
    ): JSONObject {
        fun topic(address: String) = "0x" + address.removePrefix("0x").padStart(64, '0')
        return JSONObject()
            .put("address", contract)
            .put("topics", JSONArray()
                .put(transferTopic)
                .put(topic(from))
                .put(topic(to)))
            .put("data", "0x" + BigInteger(amount).toString(16).padStart(64, '0'))
            .put("blockNumber", "0x" + block.toString(16))
            .put("logIndex", "0x" + index.toString(16))
            .put("transactionHash", "0x" + hashChar.padStart(64, '0'))
    }
}
