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
    private lateinit var passwordVault: PasswordProtectedSeedVault
    private lateinit var addressStore: WalletAddressStore
    private lateinit var biometricVault: BiometricSeedVault
    private lateinit var pinStore: FundbPinVault

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        vault = EncryptedSeedVault(context)
        passwordVault = PasswordProtectedSeedVault(context)
        addressStore = WalletAddressStore(context)
        biometricVault = BiometricSeedVault(context)
        pinStore = FundbPinVault(context, "instrumented-primary")
        vault.delete()
        passwordVault.delete()
        addressStore.delete()
        biometricVault.delete()
        pinStore.clearForTesting()
    }

    @After
    fun tearDown() {
        vault.delete()
        passwordVault.delete()
        addressStore.delete()
        biometricVault.delete()
        pinStore.clearForTesting()
    }

    @Test
    fun generatedWalletCanBeBackedUpAndRestoredToSameBscAddress() {
        val prepared = NativeWalletCore.create(context)
        assertNotNull(prepared.recoveryPhrase)
        assertTrue(Mnemonic.isValid(prepared.recoveryPhrase))
        assertBscAddress(prepared.address)
        assertFalse(NativeWalletCore.hasWallet(context))

        NativeWalletCore.save(context, prepared.recoveryPhrase, TEST_PASSWORD.toCharArray())
        val restored = NativeWalletCore.unlock(context, TEST_PASSWORD.toCharArray())
        assertEquals(prepared.address.lowercase(), restored.lowercase())
        assertThrows(Exception::class.java) { NativeWalletCore.unlock(context, "incorrect-password".toCharArray()) }
    }

    @Test
    fun importedRecoveryPhraseDerivesAndPersistsSameAddress() {
        // Public Trust Wallet Core test fixture; never a user's wallet phrase.
        val fixture = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val expected = NativeWalletCore.validateAndDeriveAddress(fixture)
        NativeWalletCore.save(context, fixture, TEST_PASSWORD.toCharArray())
        val restored = NativeWalletCore.unlock(context, TEST_PASSWORD.toCharArray())
        assertEquals(expected.lowercase(), restored?.lowercase())
    }

    @Test
    fun legacyKeystoreWalletMigratesWithoutChangingItsAddress() {
        val fixture = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val expected = NativeWalletCore.validateAndDeriveAddress(fixture)
        val legacyBytes = fixture.toByteArray(Charsets.UTF_8)
        try { vault.store(legacyBytes) } finally { legacyBytes.fill(0) }
        assertTrue(vault.hasStoredSecret())
        val migratedAddress = NativeWalletCore.unlock(context, TEST_PASSWORD.toCharArray())
        assertEquals(expected.lowercase(), migratedAddress.lowercase())
        assertTrue(passwordVault.exists())
        assertFalse(vault.hasStoredSecret())
        assertThrows(Exception::class.java) {
            NativeWalletCore.unlock(context, "wrong-wallet-password".toCharArray())
        }
    }

    @Test
    fun interruptedMigrationPreservesLegacyCopyWhenWalletSecretsDiffer() {
        val firstPhrase = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val secondPhrase = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
        val firstBytes = firstPhrase.toByteArray(Charsets.UTF_8)
        val secondBytes = secondPhrase.toByteArray(Charsets.UTF_8)
        try {
            passwordVault.store(firstBytes, TEST_PASSWORD.toCharArray())
            vault.store(secondBytes)
        } finally {
            firstBytes.fill(0)
            secondBytes.fill(0)
        }

        assertThrows(IllegalStateException::class.java) {
            NativeWalletCore.unlock(context, TEST_PASSWORD.toCharArray())
        }
        assertTrue("New vault must remain available for recovery", passwordVault.exists())
        assertTrue("Mismatched legacy wallet must never be deleted", vault.hasStoredSecret())
    }

    @Test
    fun encryptedBackupMovesWalletToEmptyInstallationAndVerifiesSameAddress() {
        val fixture = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val expected = NativeWalletCore.validateAndDeriveAddress(fixture)
        NativeWalletCore.save(context, fixture, TEST_PASSWORD.toCharArray())
        val backup = NativeWalletCore.exportEncryptedBackup(context, TEST_PASSWORD.toCharArray())
        try {
            assertTrue("Export must leave the original wallet installed", NativeWalletCore.hasWallet(context))
            assertEquals(expected.lowercase(), NativeWalletCore.unlock(context, TEST_PASSWORD.toCharArray()).lowercase())
            assertFalse("Backup bytes must not contain the plaintext recovery phrase", String(backup, Charsets.UTF_8).contains(fixture))
            passwordVault.delete()
            vault.delete()
            addressStore.delete()
            val restored = NativeWalletCore.importEncryptedBackup(context, backup, TEST_PASSWORD.toCharArray())
            assertEquals(expected.lowercase(), restored.lowercase())
            assertEquals(expected.lowercase(), NativeWalletCore.unlock(context, TEST_PASSWORD.toCharArray()).lowercase())
        } finally { backup.fill(0) }
    }

    @Test
    fun encryptedBackupRejectsWrongPasswordAndPreservesEmptyDestination() {
        val fixture = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        NativeWalletCore.save(context, fixture, TEST_PASSWORD.toCharArray())
        val backup = NativeWalletCore.exportEncryptedBackup(context, TEST_PASSWORD.toCharArray())
        try {
            passwordVault.delete()
            vault.delete()
            addressStore.delete()
            assertThrows(Exception::class.java) {
                NativeWalletCore.importEncryptedBackup(context, backup, "wrong-password-2026".toCharArray())
            }
            assertFalse(NativeWalletCore.hasWallet(context))
        } finally { backup.fill(0) }
    }

    @Test
    fun encryptedBackupRejectsCorruptedBytesWithoutCreatingWallet() {
        val fixture = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        NativeWalletCore.save(context, fixture, TEST_PASSWORD.toCharArray())
        val backup = NativeWalletCore.exportEncryptedBackup(context, TEST_PASSWORD.toCharArray())
        try {
            passwordVault.delete()
            vault.delete()
            addressStore.delete()
            backup[backup.lastIndex] = (backup.last().toInt() xor 0x01).toByte()
            assertThrows(Exception::class.java) {
                NativeWalletCore.importEncryptedBackup(context, backup, TEST_PASSWORD.toCharArray())
            }
            assertFalse(NativeWalletCore.hasWallet(context))
        } finally { backup.fill(0) }
    }

    @Test
    fun recoveryPhraseCanResetPasswordWithoutChangingWalletAddress() {
        val fixture = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val expected = NativeWalletCore.validateAndDeriveAddress(fixture)
        NativeWalletCore.save(context, fixture, TEST_PASSWORD.toCharArray())
        val newPassword = "new-test-wallet-passphrase-2026"
        val resetAddress = NativeWalletCore.resetPassword(context, fixture, newPassword.toCharArray())
        assertEquals(expected.lowercase(), resetAddress.lowercase())
        assertEquals(expected.lowercase(), NativeWalletCore.unlock(context, newPassword.toCharArray()).lowercase())
        assertThrows(Exception::class.java) {
            NativeWalletCore.unlock(context, TEST_PASSWORD.toCharArray())
        }
    }

    @Test
    fun mismatchedRecoveryPhraseCannotReplaceExistingPasswordVault() {
        val fixture = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        NativeWalletCore.save(context, fixture, TEST_PASSWORD.toCharArray())
        val otherValidPhrase = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
        assertThrows(IllegalArgumentException::class.java) {
            NativeWalletCore.resetPassword(context, otherValidPhrase, "replacement-password-2026".toCharArray())
        }
        assertTrue(NativeWalletCore.hasWallet(context))
        assertTrue(NativeWalletCore.unlock(context, TEST_PASSWORD.toCharArray()).matches(Regex("^0x[0-9a-fA-F]{40}$")))
    }

    @Test
    fun localSignerCreatesOnlyAValidBscTestnetNativeTransfer() {
        val fixture = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val sender = NativeWalletCore.validateAndDeriveAddress(fixture)
        NativeWalletCore.save(context, fixture, TEST_PASSWORD.toCharArray())
        val signed = NativeWalletCore.signBscTestnetNativeTransfer(
            context,
            TEST_PASSWORD.toCharArray(),
            97L,
            sender,
            "0x1234567890abcdef1234567890abcdef12345678",
            java.math.BigInteger.ZERO,
            java.math.BigInteger("1000000000"),
            21_000L,
            java.math.BigInteger("1000000000000000")
        )
        assertTrue("Wallet Core must return a signed raw transaction", signed.isNotEmpty())
        signed.fill(0)
    }

    @Test
    fun localSignerRejectsMainnetAndMalformedOrUnsafeNativeTransfers() {
        val fixture = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val sender = NativeWalletCore.validateAndDeriveAddress(fixture)
        NativeWalletCore.save(context, fixture, TEST_PASSWORD.toCharArray())
        assertThrows(IllegalArgumentException::class.java) {
            NativeWalletCore.signBscTestnetNativeTransfer(
                context, TEST_PASSWORD.toCharArray(), 56L, sender,
                "0x1234567890abcdef1234567890abcdef12345678",
                java.math.BigInteger.ZERO, java.math.BigInteger("1000000000"),
                21_000L, java.math.BigInteger("1000000000000000")
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            NativeWalletCore.signBscTestnetNativeTransfer(
                context, TEST_PASSWORD.toCharArray(), 97L, sender,
                "not-an-address", java.math.BigInteger.ZERO,
                java.math.BigInteger("1000000000"), 21_000L,
                java.math.BigInteger("1000000000000000")
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            NativeWalletCore.signBscTestnetNativeTransfer(
                context, TEST_PASSWORD.toCharArray(), 97L, sender,
                "0x1234567890abcdef1234567890abcdef12345678",
                java.math.BigInteger.ZERO, java.math.BigInteger("1000000000001"),
                21_000L, java.math.BigInteger("1000000000000000")
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            NativeWalletCore.signBscTestnetNativeTransfer(
                context, TEST_PASSWORD.toCharArray(), 97L, sender,
                "0x1234567890abcdef1234567890abcdef12345678",
                java.math.BigInteger.ZERO, java.math.BigInteger("1000000000"),
                21_001L, java.math.BigInteger("1000000000000000")
            )
        }
    }

    @Test
    fun sponsoredNativeAndFundbTransactionsCanBeSignedWithZeroGasPrice() {
        val fixture = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val sender = NativeWalletCore.validateAndDeriveAddress(fixture)
        NativeWalletCore.save(context, fixture, TEST_PASSWORD.toCharArray())
        val nativeSigned = NativeWalletCore.signSponsoredBscTestnetTransfer(
            context, TEST_PASSWORD.toCharArray(), 97L, sender,
            "0x1234567890abcdef1234567890abcdef12345678",
            java.math.BigInteger.ZERO, 21_000L,
            java.math.BigInteger("1000000000000000"), false
        )
        assertTrue("Sponsored native transfer must be signed locally", nativeSigned.isNotEmpty())
        nativeSigned.fill(0)

        val tokenSigned = NativeWalletCore.signSponsoredBscTestnetTransfer(
            context, TEST_PASSWORD.toCharArray(), 97L, sender,
            "0x1234567890abcdef1234567890abcdef12345678",
            java.math.BigInteger.ONE, 75_000L,
            java.math.BigInteger("3000000000000000000"), true
        )
        assertTrue("Sponsored FUNDB ERC-20 transfer must be signed locally", tokenSigned.isNotEmpty())
        tokenSigned.fill(0)
    }

    @Test
    fun sponsoredSignerRejectsMainnetAndUnsafeGasBounds() {
        val fixture = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val sender = NativeWalletCore.validateAndDeriveAddress(fixture)
        NativeWalletCore.save(context, fixture, TEST_PASSWORD.toCharArray())
        assertThrows(IllegalArgumentException::class.java) {
            NativeWalletCore.signSponsoredBscTestnetTransfer(
                context, TEST_PASSWORD.toCharArray(), 56L, sender,
                "0x1234567890abcdef1234567890abcdef12345678",
                java.math.BigInteger.ZERO, 21_000L,
                java.math.BigInteger("1000000000000000"), false
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            NativeWalletCore.signSponsoredBscTestnetTransfer(
                context, TEST_PASSWORD.toCharArray(), 97L, sender,
                "0x1234567890abcdef1234567890abcdef12345678",
                java.math.BigInteger.ZERO, 150_001L,
                java.math.BigInteger("1000000000000000"), true
            )
        }
    }

    @Test
    fun megaFuelTransferCalldataAndEligibilityParsingFailClosed() {
        val recipient = "0x1234567890abcdef1234567890abcdef12345678"
        val amount = java.math.BigInteger("3")
        val data = MegaFuelPaymasterRpc.encodeTransfer(recipient, amount)
        assertEquals(
            "0xa9059cbb" + "0".repeat(24) + recipient.removePrefix("0x") + "0".repeat(63) + "3",
            data
        )
        assertTrue(MegaFuelPaymasterRpc.isSponsorable(org.json.JSONObject("""{"jsonrpc":"2.0","id":1,"result":true}""")))
        assertTrue(MegaFuelPaymasterRpc.isSponsorable(org.json.JSONObject("""{"jsonrpc":"2.0","id":1,"result":{"is_sponsorable":true}}""")))
        assertTrue(MegaFuelPaymasterRpc.isSponsorable(org.json.JSONObject("""{"jsonrpc":"2.0","id":1,"result":{"Sponsorable":true,"SponsorName":"FundB Testnet"}}""")))
        assertFalse(MegaFuelPaymasterRpc.isSponsorable(org.json.JSONObject("""{"jsonrpc":"2.0","id":1,"result":false}""")))
        assertFalse(MegaFuelPaymasterRpc.isSponsorable(org.json.JSONObject("""{"jsonrpc":"2.0","id":1,"error":{"code":-1}}""")))
    }

    @Test
    fun nativeTbnbAmountConversionPreservesEighteenDecimals() {
        assertEquals(java.math.BigInteger("125000000000000000"), BscTestnetTransactionRpc.parseAmountToWei("0.125"))
        assertEquals("0.125", BscTestnetTransactionRpc.formatWei(java.math.BigInteger("125000000000000000")))
        assertThrows(IllegalArgumentException::class.java) {
            BscTestnetTransactionRpc.parseAmountToWei("0.0000000000000000001")
        }
        assertThrows(IllegalArgumentException::class.java) {
            BscTestnetTransactionRpc.parseAmountToWei("-1")
        }
        assertThrows(IllegalArgumentException::class.java) {
            BscTestnetTransactionRpc.parseAmountToWei("0")
        }
    }

    @Test
    fun receiveQrRoundTripsOnlyThePublicBscAddress() {
        val address = "0x1234567890abcdef1234567890abcdef12345678"
        val size = 400
        val hints = mapOf(
            com.google.zxing.EncodeHintType.ERROR_CORRECTION to com.google.zxing.qrcode.decoder.ErrorCorrectionLevel.M,
            com.google.zxing.EncodeHintType.MARGIN to 2
        )
        val matrix = com.google.zxing.qrcode.QRCodeWriter().encode(
            address, com.google.zxing.BarcodeFormat.QR_CODE, size, size, hints
        )
        val pixels = IntArray(size * size) { index ->
            val x = index % size
            val y = index / size
            if (matrix[x, y]) android.graphics.Color.BLACK else android.graphics.Color.WHITE
        }
        val source = com.google.zxing.RGBLuminanceSource(size, size, pixels)
        val decoded = com.google.zxing.qrcode.QRCodeReader().decode(
            com.google.zxing.BinaryBitmap(com.google.zxing.common.HybridBinarizer(source))
        )
        assertEquals(address, decoded.text)
    }

    @Test
    fun testnetBalanceFormattingUsesEighteenDecimalWeiUnits() {
        assertEquals("1.000000", BscTestnetReadOnlyRpc.formatTbnb(java.math.BigInteger("1000000000000000000")))
        assertEquals("0.125000", BscTestnetReadOnlyRpc.formatTbnb(java.math.BigInteger("125000000000000000")))
        assertEquals("0.000000", BscTestnetReadOnlyRpc.formatTbnb(java.math.BigInteger.ZERO))
    }

    @Test
    fun fundbTokenBalanceFormattingUsesVerifiedEighteenDecimals() {
        assertEquals("1.000000", BscTestnetReadOnlyRpc.formatFundb(java.math.BigInteger("1000000000000000000")))
        assertEquals("0.125000", BscTestnetReadOnlyRpc.formatFundb(java.math.BigInteger("125000000000000000")))
        assertEquals("0.000000", BscTestnetReadOnlyRpc.formatFundb(java.math.BigInteger.ZERO))
        assertThrows(IllegalArgumentException::class.java) {
            BscTestnetReadOnlyRpc.formatFundb(java.math.BigInteger("-1"))
        }
    }

    @Test
    fun invalidRecoveryPhraseIsRejectedWithoutSavingAnything() {
        assertThrows(IllegalArgumentException::class.java) {
            NativeWalletCore.validateAndDeriveAddress("not a valid wallet recovery phrase")
        }
        assertFalse(vault.hasStoredSecret())
    }

    @Test
    fun separateFundbPinIsKeystoreBackedAndVerifiesWithoutStoringPlaintext() {
        val pinVault = FundbPinVault(context, "instrumented-test")
        pinVault.clearForTesting()
        try {
            assertFalse(pinVault.isConfigured())
            assertThrows(IllegalArgumentException::class.java) {
                pinVault.setPin("12345".toCharArray())
            }
            pinVault.setPin("482619".toCharArray())
            assertTrue(pinVault.isConfigured())
            assertFalse(pinVault.verify("000000".toCharArray()))
            assertTrue(pinVault.verify("482619".toCharArray()))
        } finally {
            pinVault.clearForTesting()
        }
    }

    @Test
    fun fundbPinAppliesTemporaryLockoutAndCanBeResetAfterWalletPasswordVerification() {
        val pinVault = FundbPinVault(context, "instrumented-lockout-test")
        pinVault.clearForTesting()
        try {
            pinVault.setPin("731905".toCharArray())
            repeat(5) { assertFalse(pinVault.verify("000000".toCharArray())) }
            assertThrows(IllegalStateException::class.java) {
                pinVault.verify("731905".toCharArray())
            }
            // The app calls setPin only after the existing wallet password has
            // authenticated and matched the saved public address.
            pinVault.setPin("640218".toCharArray())
            assertTrue(pinVault.verify("640218".toCharArray()))
        } finally {
            pinVault.clearForTesting()
        }
    }

    private companion object { const val TEST_PASSWORD = "test-only-wallet-passphrase-2026" }

    private fun assertBscAddress(address: String) {
        org.junit.Assert.assertTrue(address.matches(Regex("^0x[0-9a-fA-F]{40}$")))
    }
    
    @Test
    fun sixDigitFundbPinIsDeviceProtectedAndCanBeChangedOrCleared() {
        val store = FundbPinVault(context, "instrumented-pin-test")
        store.clearForTesting()
        assertFalse(store.isConfigured())
        store.setPin("482916".toCharArray())
        assertTrue(store.isConfigured())
        assertTrue(FundbPinVault(context, "instrumented-pin-test").verify("482916".toCharArray()))
        assertFalse(FundbPinVault(context, "instrumented-pin-test").verify("482915".toCharArray()))
        assertTrue(FundbPinVault(context, "instrumented-pin-test").verify("482916".toCharArray()))
        store.setPin("731604".toCharArray())
        assertFalse(FundbPinVault(context, "instrumented-pin-test").verify("482916".toCharArray()))
        assertTrue(FundbPinVault(context, "instrumented-pin-test").verify("731604".toCharArray()))
        store.clearForTesting()
        assertFalse(store.isConfigured())
    }

    @Test
    fun sixDigitFundbPinRejectsMalformedValues() {
        val store = FundbPinVault(context, "instrumented-pin-test")
        store.clearForTesting()
        assertThrows(IllegalArgumentException::class.java) { store.setPin("12345".toCharArray()) }
        assertFalse(store.isConfigured())
    }

    @Test
    fun nativeTbnbHistorySnapshotPersistsAndIsScopedToWalletAddress() {
        val address = "0x1111111111111111111111111111111111111111"
        val otherAddress = "0x2222222222222222222222222222222222222222"
        val file = java.io.File(context.cacheDir, "tbnb-history-test-${System.nanoTime()}.json")
        val store = TbnbHistoryStore(file)
        val transfer = TbnbTransfer(
            transactionHash = "0x" + "a".repeat(64),
            blockNumber = java.math.BigInteger("12345"),
            timestampSeconds = java.math.BigInteger("1760000000"),
            fromAddress = otherAddress,
            toAddress = address,
            amount = "1.250000",
            gasFee = "0.000021",
            direction = "Received",
            status = "CONFIRMED"
        )
        try {
            store.write(address, listOf(transfer), java.math.BigInteger("12300"))
            val restored = TbnbHistoryStore(file).read(address)
            assertNotNull(restored)
            assertEquals(address, restored?.address)
            assertEquals(1, restored?.transfers?.size)
            assertEquals(transfer.transactionHash, restored?.transfers?.first()?.transactionHash)
            assertEquals(java.math.BigInteger("12300"), restored?.nextOlderEndBlock)
            assertEquals(null, store.read(otherAddress))
        } finally {
            file.delete(); java.io.File(file.path + ".bak").delete(); java.io.File(file.path + ".new").delete()
        }
    }

    @Test
    fun nativeTbnbHistoryRejectsCorruptSnapshotWithoutReplacingIt() {
        val address = "0x1111111111111111111111111111111111111111"
        val file = java.io.File(context.cacheDir, "tbnb-history-corrupt-${System.nanoTime()}.json")
        file.writeText("{not-json")
        try {
            assertThrows(java.io.IOException::class.java) { TbnbHistoryStore(file).read(address) }
            assertEquals("{not-json", file.readText())
        } finally {
            file.delete(); java.io.File(file.path + ".bak").delete(); java.io.File(file.path + ".new").delete()
        }
    }

    @Test
    fun secondaryWalletProfileHasIndependentEncryptedSeedAndAddress() {
        val primary = WalletKeyManager(context, "primary")
        val secondary = WalletKeyManager(context, "profile-secondary")
        val primaryPrepared = primary.prepareNewWallet()
        val secondaryPrepared = secondary.prepareNewWallet()
        val primaryAddress = primary.saveRecoveryPhrase(primaryPrepared.recoveryPhrase, TEST_PASSWORD.toCharArray())
        try {
            assertFalse(secondary.hasWallet())
            val secondaryAddress = secondary.saveRecoveryPhrase(secondaryPrepared.recoveryPhrase, TEST_PASSWORD.toCharArray())
            assertTrue(!primaryAddress.equals(secondaryAddress, ignoreCase = true))
            assertEquals(primaryAddress.lowercase(), primary.address(TEST_PASSWORD.toCharArray()).lowercase())
            assertEquals(secondaryAddress.lowercase(), secondary.address(TEST_PASSWORD.toCharArray()).lowercase())
            assertTrue(primary.hasWallet())
            assertTrue(secondary.hasWallet())
        } finally {
            PasswordProtectedSeedVault(context, "profile-secondary").delete()
            EncryptedSeedVault(context, "profile-secondary").delete()
            WalletAddressStore(context, "profile-secondary").delete()
            BiometricSeedVault(context, "profile-secondary").delete()
        }
    }

    @Test
    fun walletProfilesKeepSeparateSixDigitPinCredentials() {
        val primaryPin = FundbPinVault(context, "primary")
        val secondaryPin = FundbPinVault(context, "profile-secondary")
        primaryPin.clearForTesting()
        secondaryPin.clearForTesting()
        try {
            primaryPin.setPin("135790".toCharArray())
            secondaryPin.setPin("246801".toCharArray())
            assertTrue(primaryPin.verify("135790".toCharArray()))
            assertFalse(primaryPin.verify("246801".toCharArray()))
            assertTrue(secondaryPin.verify("246801".toCharArray()))
            assertFalse(secondaryPin.verify("135790".toCharArray()))
        } finally {
            primaryPin.clearForTesting()
            secondaryPin.clearForTesting()
        }
    }

    @Test
    fun sponsoredSendHistoryPersistsPendingAndConfirmedLifecycle() {
        val address = "0x1111111111111111111111111111111111111111"
        val recipient = "0x2222222222222222222222222222222222222222"
        val hash = "0x" + "b".repeat(64)
        val file = java.io.File(context.cacheDir, "sponsored-history-${System.nanoTime()}.json")
        val store = SponsoredSendHistoryStore(file)
        val record = SponsoredSendRecord(
            transactionHash = hash,
            sender = address,
            recipient = recipient,
            asset = "tFUNDB",
            amount = "3",
            submittedAtMillis = 1760000000000L,
            status = "PENDING"
        )
        try {
            store.addPending(address, record)
            assertEquals("PENDING", SponsoredSendHistoryStore(file).read(address).single().status)
            store.updateStatus(address, hash, "CONFIRMED")
            assertEquals("CONFIRMED", store.read(address).single().status)
            assertTrue(store.read(recipient).isEmpty())
        } finally {
            file.delete(); java.io.File(file.path + ".bak").delete(); java.io.File(file.path + ".new").delete()
        }
    }

    @Test
    fun sponsoredSendHistoryRejectsCorruptSnapshotWithoutOverwritingIt() {
        val address = "0x1111111111111111111111111111111111111111"
        val file = java.io.File(context.cacheDir, "sponsored-history-corrupt-${System.nanoTime()}.json")
        file.writeText("broken")
        try {
            assertThrows(java.io.IOException::class.java) { SponsoredSendHistoryStore(file).read(address) }
            assertEquals("broken", file.readText())
        } finally {
            file.delete(); java.io.File(file.path + ".bak").delete(); java.io.File(file.path + ".new").delete()
        }
    }

    @Test
    fun encryptedBackupFromSecondaryProfileRestoresIntoAnotherProfile() {
        val source = WalletKeyManager(context, "profile-secondary")
        val destination = WalletKeyManager(context, "profile-third")
        val prepared = source.prepareNewWallet()
        source.saveRecoveryPhrase(prepared.recoveryPhrase, TEST_PASSWORD.toCharArray())
        val backup = source.exportEncryptedBackup(TEST_PASSWORD.toCharArray())
        try {
            val restored = destination.importEncryptedBackup(backup, TEST_PASSWORD.toCharArray())
            assertEquals(prepared.address.lowercase(), restored.lowercase())
            assertEquals(prepared.address.lowercase(), destination.address(TEST_PASSWORD.toCharArray()).lowercase())
            assertTrue(source.hasWallet())
            assertTrue(destination.hasWallet())
        } finally {
            backup.fill(0)
            for (profile in listOf("profile-secondary", "profile-third")) {
                PasswordProtectedSeedVault(context, profile).delete()
                EncryptedSeedVault(context, profile).delete()
                WalletAddressStore(context, profile).delete()
                BiometricSeedVault(context, profile).delete()
            }
        }
    }
}
