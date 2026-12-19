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
    fun androidNetworkAndTokenomicsMatchTheApprovedFundbConfiguration() {
        assertEquals(97, FundbEconomics.TESTNET_CHAIN_ID)
        assertEquals("0x61", FundbEconomics.TESTNET_CHAIN_ID_HEX)
        assertEquals("0x6903a593920f9aa15d0673048a4d4eb40c5ee827", FundbEconomics.TOKEN_CONTRACT)
        assertEquals(18, FundbEconomics.TOKEN_DECIMALS)
        assertEquals(86_400, FundbEconomics.MINING_SESSION_SECONDS)
        assertEquals(3.0, FundbEconomics.BASE_SESSION_REWARD, 0.0)
        assertEquals(7, FundbEconomics.REQUIRED_CONSECUTIVE_DAYS)
        assertEquals(21.0, FundbEconomics.MINIMUM_WITHDRAWAL, 0.0)
        assertEquals(105.0, FundbEconomics.MAXIMUM_WITHDRAWAL, 0.0)
        assertEquals(168, FundbEconomics.WITHDRAWAL_COOLDOWN_HOURS)
        assertEquals(10_000_000_000L, FundbEconomics.PROPOSED_TOTAL_SUPPLY)
        assertEquals(3_500, FundbEconomics.COMMUNITY_ALLOCATION_MIN_BPS)
        assertEquals(4_000, FundbEconomics.COMMUNITY_ALLOCATION_MAX_BPS)
    }

    @Test
    fun negativeSupplyIsRejected() {
        assertThrows(IllegalArgumentException::class.java) {
            BscTestnetReadOnlyRpc.formatFundb(BigInteger("-1"))
        }
    }
}
