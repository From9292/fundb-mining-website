package com.fundb.mining

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.math.BigInteger

/** Pure response/encoding checks; these tests never contact MegaFuel or broadcast. */
class MegaFuelPaymasterRpcInstrumentedTest {
    @Test
    fun acceptsDocumentedSponsorEligibilityResponse() {
        assertTrue(MegaFuelPaymasterRpc.isSponsorable(JSONObject("""{"jsonrpc":"2.0","id":1,"result":{"Sponsorable":true,"SponsorName":"FundB"}}""")))
    }

    @Test
    fun acceptsCompatibilityEligibilityFieldNames() {
        assertTrue(MegaFuelPaymasterRpc.isSponsorable(JSONObject("""{"result":{"is_sponsorable":true}}""")))
        assertTrue(MegaFuelPaymasterRpc.isSponsorable(JSONObject("""{"result":{"isSponsorable":true}}""")))
        assertTrue(MegaFuelPaymasterRpc.isSponsorable(JSONObject("""{"result":true}""")))
    }

    @Test
    fun failsClosedForNegativeMissingOrErroredEligibility() {
        assertFalse(MegaFuelPaymasterRpc.isSponsorable(JSONObject("""{"result":{"Sponsorable":false}}""")))
        assertFalse(MegaFuelPaymasterRpc.isSponsorable(JSONObject("""{"result":{}}""")))
        assertFalse(MegaFuelPaymasterRpc.isSponsorable(JSONObject("""{"error":{"code":-32000,"message":"not eligible"}}""")))
    }

    @Test
    fun encodesOnlyStandardErc20TransferSelectorRecipientAndAmount() {
        val recipient = "0x1234567890abcdef1234567890abcdef12345678"
        val amount = BigInteger("1000000000000000000")
        val expected = "0xa9059cbb" +
            recipient.removePrefix("0x").padStart(64, '0') +
            amount.toString(16).padStart(64, '0')
        assertEquals(expected, MegaFuelPaymasterRpc.encodeTransfer(recipient, amount))
    }
}
