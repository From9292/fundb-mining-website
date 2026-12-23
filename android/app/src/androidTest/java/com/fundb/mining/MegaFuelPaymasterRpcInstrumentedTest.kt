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
    fun acceptsOnlyTheFundBNamedSponsorPolicy() {
        val fundb = JSONObject("""{"result":{"Sponsorable":true,"SponsorName":"FundB"}}""")
        val other = JSONObject("""{"result":{"Sponsorable":true,"SponsorName":"Other Sponsor"}}""")
        val unnamed = JSONObject("""{"result":{"Sponsorable":true}}""")
        assertEquals("FundB", MegaFuelPaymasterRpc.fundbSponsorName(fundb))
        assertEquals(null, MegaFuelPaymasterRpc.fundbSponsorName(other))
        assertEquals(null, MegaFuelPaymasterRpc.fundbSponsorName(unnamed))
    }

    @Test
    fun failsClosedForNegativeMissingOrErroredEligibility() {
        assertFalse(MegaFuelPaymasterRpc.isSponsorable(JSONObject("""{"result":{"Sponsorable":false}}""")))
        assertFalse(MegaFuelPaymasterRpc.isSponsorable(JSONObject("""{"result":{}}""")))
        assertFalse(MegaFuelPaymasterRpc.isSponsorable(JSONObject("""{"error":{"code":-32000,"message":"not eligible"}}""")))
    }

    @Test
    fun rejectsReceiptsThatDoNotMatchTheSubmittedHash() {
        val hash = "0x" + "a".repeat(64)
        val matching = JSONObject("""{"transactionHash":"$hash","status":"0x1"}""")
        val mismatching = JSONObject("""{"transactionHash":"0x${"b".repeat(64)}","status":"0x1"}""")
        assertTrue(MegaFuelPaymasterRpc.receiptMatchesHash(hash, matching))
        assertFalse(MegaFuelPaymasterRpc.receiptMatchesHash(hash, mismatching))
        assertFalse(MegaFuelPaymasterRpc.receiptMatchesHash("invalid", matching))
    }

    @Test
    fun doesNotReportSuccessBeforeTwelveBlockConfirmations() {
        assertFalse(MegaFuelPaymasterRpc.hasRequiredConfirmations(BigInteger.valueOf(100), BigInteger.valueOf(110)))
        assertTrue(MegaFuelPaymasterRpc.hasRequiredConfirmations(BigInteger.valueOf(100), BigInteger.valueOf(111)))
        assertFalse(MegaFuelPaymasterRpc.hasRequiredConfirmations(BigInteger.valueOf(100), BigInteger.valueOf(99)))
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

    @Test
    fun signsNativeSponsoredTransferWithZeroGasPriceAndBscTestnetChainId() {
        val phrase = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val recipient = "0x1234567890abcdef1234567890abcdef12345678"
        val amount = BigInteger("123456789")
        val raw = BscTestnetTransactionSigner.signSponsoredNativeTransfer(
            phrase, 97L, recipient, BigInteger.valueOf(3L), 21_000L, amount
        )
        val fields = decodeLegacyTransaction(raw)
        assertEquals(9, fields.size)
        assertTrue(fields[1].isEmpty()) // RLP empty string = gasPrice zero
        assertEquals(21_000L, BigInteger(1, fields[2]).longValueExact())
        assertEquals(recipient.removePrefix("0x").lowercase(), fields[3].toHex())
        assertEquals(amount, BigInteger(1, fields[4]))
        assertTrue(fields[5].isEmpty())
        val v = BigInteger(1, fields[6]).longValueExact()
        assertTrue(v == 229L || v == 230L) // EIP-155 replay protection for chain ID 97
    }

    @Test
    fun signsFundbTransferToOnlyTheConfiguredTestnetTokenContractWithZeroGasPrice() {
        val phrase = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val recipient = "0x1234567890abcdef1234567890abcdef12345678"
        val amount = BigInteger("1000000000000000000")
        val raw = BscTestnetTransactionSigner.signSponsoredFundbTransfer(
            phrase, 97L, recipient, BigInteger.valueOf(4L), 80_000L, amount
        )
        val fields = decodeLegacyTransaction(raw)
        assertTrue(fields[1].isEmpty())
        assertEquals("6903a593920f9aa15d0673048a4d4eb40c5ee827", fields[3].toHex())
        assertTrue(fields[4].isEmpty())
        val data = fields[5].toHex()
        val expected = "a9059cbb" +
            recipient.removePrefix("0x").lowercase().padStart(64, '0') +
            amount.toString(16).padStart(64, '0')
        assertEquals(expected, data)
        val v = BigInteger(1, fields[6]).longValueExact()
        assertTrue(v == 229L || v == 230L)
    }

    private fun decodeLegacyTransaction(encoded: ByteArray): List<ByteArray> {
        fun header(bytes: ByteArray, offset: Int): Triple<Boolean, Int, Int> {
            val prefix = bytes[offset].toInt() and 0xff
            return when {
                prefix <= 0x7f -> Triple(false, offset, 1)
                prefix <= 0xb7 -> Triple(false, offset + 1, prefix - 0x80)
                prefix <= 0xbf -> {
                    val count = prefix - 0xb7
                    val length = readLength(bytes, offset + 1, count)
                    Triple(false, offset + 1 + count, length)
                }
                prefix <= 0xf7 -> Triple(true, offset + 1, prefix - 0xc0)
                else -> {
                    val count = prefix - 0xf7
                    val length = readLength(bytes, offset + 1, count)
                    Triple(true, offset + 1 + count, length)
                }
            }
        }
        val top = header(encoded, 0)
        require(top.first) { "Signed legacy transaction must be an RLP list" }
        val end = top.second + top.third
        val result = mutableListOf<ByteArray>()
        var cursor = top.second
        while (cursor < end) {
            val item = header(encoded, cursor)
            require(!item.first) { "Legacy transaction fields must be RLP strings" }
            val next = item.second + item.third
            require(next <= end) { "Malformed RLP transaction field" }
            result += encoded.copyOfRange(item.second, next)
            cursor = next
        }
        require(cursor == end) { "Malformed RLP transaction length" }
        return result
    }

    private fun readLength(bytes: ByteArray, offset: Int, count: Int): Int {
        require(count in 1..4)
        var length = 0
        repeat(count) { index ->
            length = (length shl 8) or (bytes[offset + index].toInt() and 0xff)
        }
        return length
    }

    private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }
}
