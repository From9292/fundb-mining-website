package com.fundb.mining

import androidx.test.ext.junit.runners.AndroidJUnit4
import java.math.BigInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith

/** Read-only token supply formatting tests use deterministic integer fixtures only. */
@RunWith(AndroidJUnit4::class)
class BscTestnetSupplyReadOnlyTest {
    @Test
    fun proposedTenBillionTokenSupplyFormatsWithoutFloatingPointLoss() {
        val raw = BigInteger("10000000000000000000000000000")
        assertEquals("10000000000.000000", BscTestnetReadOnlyRpc.formatFundb(raw))
    }

    @Test
    fun smallFractionalSupplyUsesSixDecimalPlaces() {
        assertEquals("0.000001", BscTestnetReadOnlyRpc.formatFundb(BigInteger("1999999999999")))
    }

    @Test
    fun negativeSupplyIsRejected() {
        assertThrows(IllegalArgumentException::class.java) {
            BscTestnetReadOnlyRpc.formatFundb(BigInteger("-1"))
        }
    }
}
