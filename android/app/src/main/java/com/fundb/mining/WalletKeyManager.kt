package com.fundb.mining

import android.content.Context
import wallet.core.jni.CoinType
import wallet.core.jni.HDWallet
import wallet.core.jni.Mnemonic
import java.text.Normalizer
import java.util.Locale


/**
 * BIP-39 requires NFKD normalization. Clipboard text can contain Unicode
 * separators (including non-breaking spaces) that ordinary \\s handling misses.
 * Remove only invisible clipboard separators, normalize compatibility forms,
 * then collapse all Unicode separators to one ASCII space.
 */
internal object BIP39PhraseNormalizer {
    fun normalize(input: String): String =
        Normalizer.normalize(input.replace("\uFEFF", "").replace("\u200B", "").replace("\u2060", ""), Normalizer.Form.NFKD)
            .lowercase(Locale.ROOT)
            .replace(Regex("[\\p{Z}\\s]+"), " ")
            .trim()

    /** Trust Wallet Core validates the English BIP-39 wordlist only. */
    fun requireValidEnglishMnemonic(phrase: String) {
        val words = phrase.split(' ').filter { it.isNotBlank() }
        require(words.size in setOf(12, 15, 18, 21, 24)) {
            "SafePal phrase has ${words.size} words. BIP-39 phrases must contain 12, 15, 18, 21 or 24 words."
        }
        val unsupportedPositions = words.mapIndexedNotNull { index, word ->
            if (Mnemonic.isValidWord(word)) null else index + 1
        }
        require(unsupportedPositions.isEmpty()) {
            "SafePal phrase contains words outside the supported English BIP-39 list at position(s): " +
                unsupportedPositions.joinToString(", ") +
                ". Check the selected SafePal recovery language and spelling. No phrase words were sent."
        }
        require(Mnemonic.isValid(phrase)) {
            "The words are recognized, but the BIP-39 checksum is invalid. Recheck the word order and each word against SafePal. Nothing was sent."
        }
    }
}

/** Native-only BIP-39 / BIP-44 lifecycle for BNB Smart Chain-compatible accounts. */
internal class WalletKeyManager(private val context: Context, private val profileId: String = "primary") {
    private val passwordVault = PasswordProtectedSeedVault(context.applicationContext, profileId)
    // Retained only to migrate wallets created by the earlier Android-Keystore-only preview.
    private val legacyVault = EncryptedSeedVault(context.applicationContext, profileId)
    private val addressStore = WalletAddressStore(context.applicationContext, profileId)
    private val biometricVault = BiometricSeedVault(context.applicationContext, profileId)

    init { System.loadLibrary("TrustWalletCore") }

    data class CreatedWallet(val recoveryPhrase: String, val address: String)

    fun prepareNewWallet(): CreatedWallet {
        check(!hasWallet()) { "A wallet already exists on this device" }
        val wallet = HDWallet(128, "")
        val phrase = wallet.mnemonic()
        check(Mnemonic.isValid(phrase)) { "Wallet library returned an invalid recovery phrase" }
        val address = wallet.getAddressForCoin(CoinType.ETHEREUM)
        check(isBscAddress(address)) { "Wallet library returned an invalid BNB-compatible address" }
        return CreatedWallet(phrase, address)
    }

    @Synchronized
    fun hasWallet(): Boolean = passwordVault.exists() || legacyVault.hasStoredSecret() || biometricVault.exists()

    @Synchronized
    fun saveRecoveryPhrase(phraseInput: String, password: CharArray): String {
        check(!hasWallet()) { "A wallet already exists on this device" }
        val phrase = BIP39PhraseNormalizer.normalize(phraseInput)
        BIP39PhraseNormalizer.requireValidEnglishMnemonic(phrase)
        val wallet = HDWallet(phrase, "")
        val address = wallet.getAddressForCoin(CoinType.ETHEREUM)
        require(isBscAddress(address)) { "Could not derive a valid BNB-compatible address" }
        val bytes = phrase.toByteArray(Charsets.UTF_8)
        try {
            // Commit encrypted recovery material first. If metadata persistence
            // fails (for example, storage exhaustion), unlock can safely derive
            // and repair the public address metadata without losing the wallet.
            passwordVault.store(bytes, password)
            addressStore.write(address)
        } finally { bytes.fill(0) }
        return address
    }

    /** Replaces only the encryption password after the recovery phrase matches the saved public address. */
    @Synchronized
    fun resetPasswordFromRecoveryPhrase(phraseInput: String, newPassword: CharArray): String {
        val phrase = BIP39PhraseNormalizer.normalize(phraseInput)
        BIP39PhraseNormalizer.requireValidEnglishMnemonic(phrase)
        val address = HDWallet(phrase, "").getAddressForCoin(CoinType.ETHEREUM)
        require(isBscAddress(address)) { "Recovery phrase did not derive a valid BNB address" }
        val recordedAddress = addressStore.read()
            ?: throw IllegalStateException("Wallet identity metadata is unavailable; unlock the wallet once before resetting its password")
        require(recordedAddress.equals(address, ignoreCase = true)) {
            "Recovery phrase does not match the wallet saved on this device"
        }
        val bytes = phrase.toByteArray(Charsets.UTF_8)
        try {
            // Preserve the legacy encrypted copy until the replacement can be
            // decrypted and byte-for-byte verified with the new password.
            passwordVault.store(bytes, newPassword)
            val verified = passwordVault.load(newPassword)
            try {
                check(verified.contentEquals(bytes)) {
                    "New wallet encryption could not be verified; the previous wallet copy was preserved"
                }
            } finally { verified.fill(0) }
            if (legacyVault.hasStoredSecret()) legacyVault.delete()
        } finally { bytes.fill(0) }
        return address
    }

    /** Unlocks with the user's password. Legacy preview vaults migrate atomically on first unlock. */
    @Synchronized
    fun address(password: CharArray): String {
        val bytes = loadOrMigrate(password)
        try {
            val phrase = bytes.toString(Charsets.UTF_8)
            val address = HDWallet(phrase, "").getAddressForCoin(CoinType.ETHEREUM)
            check(isBscAddress(address)) { "Stored wallet did not derive a valid BNB-compatible address" }
            val recordedAddress = addressStore.read()
            if (recordedAddress != null) {
                check(recordedAddress.equals(address, ignoreCase = true)) { "Wallet address metadata does not match the decrypted recovery phrase" }
            } else {
                addressStore.write(address)
            }
            return address
        } finally { bytes.fill(0) }
    }

    @Synchronized
    private fun loadOrMigrate(password: CharArray): ByteArray {
        if (passwordVault.exists()) {
            val secret = passwordVault.load(password)
            // If an earlier migration was interrupted after writing v2, compare both
            // decrypted copies before removing the legacy copy.
            if (legacyVault.hasStoredSecret()) {
                val legacy = legacyVault.load() ?: run {
                    secret.fill(0)
                    throw IllegalStateException("Legacy wallet data is unavailable; the encrypted copy was preserved")
                }
                try {
                    val verified = secret
                    check(verified.contentEquals(legacy)) {
                        "Wallet copies do not match; the legacy encrypted wallet was preserved"
                    }
                    legacyVault.delete()
                } catch (error: Exception) {
                    secret.fill(0)
                    throw error
                } finally { legacy.fill(0) }
            }
            return secret
        }
        check(legacyVault.hasStoredSecret()) { "No wallet is saved on this device" }
        val legacy = legacyVault.load()
            ?: throw IllegalStateException("Legacy wallet data is unavailable")
        try {
            passwordVault.store(legacy, password)
            // A successful write alone is not enough: verify that the new
            // ciphertext decrypts to the exact legacy secret before deleting
            // the only previously readable wallet copy.
            val verified = passwordVault.load(password)
            try {
                check(verified.contentEquals(legacy)) {
                    "Wallet migration verification failed; the previous encrypted wallet copy was preserved"
                }
            } finally { verified.fill(0) }
            legacyVault.delete()
            return legacy.copyOf()
        } catch (error: Exception) {
            throw error
        } finally { legacy.fill(0) }
    }

    /**
     * Exports a portable backup containing only the password-encrypted seed envelope,
     * its format version and the public BSC address used for post-import verification.
     */
    @Synchronized
    fun exportEncryptedBackup(password: CharArray): ByteArray {
        val address = address(password)
        val encrypted = passwordVault.exportEncryptedEnvelope(password)
        try {
            val addressBytes = address.lowercase().toByteArray(Charsets.US_ASCII)
            require(addressBytes.size == BACKUP_ADDRESS_BYTES) { "Wallet address cannot be encoded safely" }
            return java.nio.ByteBuffer.allocate(BACKUP_HEADER_BYTES + addressBytes.size + 4 + encrypted.size)
                .put(BACKUP_MAGIC).put(BACKUP_VERSION).put(addressBytes).putInt(encrypted.size)
                .put(encrypted).array()
        } finally { encrypted.fill(0) }
    }

    /**
     * Imports only into an empty app-private vault. The encrypted seed is decrypted
     * with the original wallet password and its derived address must match the
     * public address embedded in the backup before the wallet is accepted.
     */
    @Synchronized
    fun importEncryptedBackup(backup: ByteArray, password: CharArray): String {
        check(!hasWallet()) { "A wallet already exists on this device" }
        require(backup.size >= BACKUP_HEADER_BYTES + BACKUP_ADDRESS_BYTES + 4 + 1) {
            "Encrypted wallet backup is truncated"
        }
        val buffer = java.nio.ByteBuffer.wrap(backup)
        val magic = ByteArray(BACKUP_MAGIC.size).also(buffer::get)
        require(magic.contentEquals(BACKUP_MAGIC)) { "This is not a FundB encrypted wallet backup" }
        require(buffer.get() == BACKUP_VERSION) { "Unsupported FundB wallet backup version" }
        val expectedAddress = ByteArray(BACKUP_ADDRESS_BYTES).also(buffer::get)
            .toString(Charsets.US_ASCII)
        require(expectedAddress.matches(Regex("^0x[0-9a-f]{40}$"))) {
            "Backup public wallet address is invalid"
        }
        val envelopeLength = buffer.int
        require(envelopeLength > 0 && envelopeLength == buffer.remaining()) {
            "Encrypted wallet backup length is invalid"
        }
        val encrypted = ByteArray(envelopeLength).also(buffer::get)
        var secret: ByteArray? = null
        try {
            secret = passwordVault.importEncryptedEnvelope(encrypted, password)
            val phrase = secret.toString(Charsets.UTF_8)
            require(wallet.core.jni.Mnemonic.isValid(phrase)) {
                "Encrypted backup does not contain a valid recovery phrase"
            }
            val derivedAddress = wallet.core.jni.HDWallet(phrase, "").getAddressForCoin(wallet.core.jni.CoinType.ETHEREUM)
            check(isBscAddress(derivedAddress) && derivedAddress.equals(expectedAddress, ignoreCase = true)) {
                "Recovered wallet address does not match the original wallet; import was rejected"
            }
            addressStore.write(derivedAddress)
            return derivedAddress
        } catch (error: Exception) {
            // Never erase a previously existing wallet. This method starts only
            // when hasWallet() is false; remove only the failed imported ciphertext.
            if (passwordVault.exists() && addressStore.read() == null) passwordVault.delete()
            throw error
        } finally {
            encrypted.fill(0)
            secret?.fill(0)
            password.fill(0.toChar())
        }
    }

    /** Signs a plain native tBNB transfer locally after re-unlocking the existing password vault. */
    fun signBscTestnetNativeTransfer(
        password: CharArray,
        chainId: Long,
        expectedSender: String,
        recipient: String,
        nonce: java.math.BigInteger,
        gasPriceWei: java.math.BigInteger,
        gasLimit: Long,
        amountWei: java.math.BigInteger
    ): ByteArray {
        val secret = loadOrMigrate(password)
        try {
            val phrase = secret.toString(Charsets.UTF_8)
            val derivedAddress = HDWallet(phrase, "").getAddressForCoin(CoinType.ETHEREUM)
            check(isBscAddress(derivedAddress)) { "Stored wallet did not derive a valid BNB address" }
            val recordedAddress = addressStore.read()
                ?: throw IllegalStateException("Wallet identity metadata is unavailable")
            check(recordedAddress.equals(derivedAddress, ignoreCase = true)) {
                "Wallet address metadata does not match the decrypted recovery phrase"
            }
            check(expectedSender.matches(Regex("^0x[0-9a-fA-F]{40}$")) &&
                expectedSender.equals(derivedAddress, ignoreCase = true)) {
                "The reviewed sender address does not match the unlocked wallet"
            }
            return BscTestnetTransactionSigner.signNativeTransfer(
                phrase, chainId, recipient, nonce, gasPriceWei, gasLimit, amountWei
            )
        } finally { secret.fill(0); password.fill(0.toChar()) }
    }

    /** Signs a paymaster-sponsored testnet native or FUNDB transfer after password re-verification. */
    @Synchronized
    fun signSponsoredBscTestnetTransfer(
        password: CharArray,
        chainId: Long,
        expectedSender: String,
        recipient: String,
        nonce: java.math.BigInteger,
        gasLimit: Long,
        amountRaw: java.math.BigInteger,
        fundbToken: Boolean
    ): ByteArray {
        val secret = try {
            loadOrMigrate(password)
        } catch (error: Exception) {
            password.fill(0.toChar())
            throw error
        }
        try {
            val phrase = secret.toString(Charsets.UTF_8)
            val derivedAddress = HDWallet(phrase, "").getAddressForCoin(CoinType.ETHEREUM)
            check(isBscAddress(derivedAddress)) { "Stored wallet did not derive a valid BNB address" }
            val recordedAddress = addressStore.read()
                ?: throw IllegalStateException("Wallet identity metadata is unavailable")
            check(recordedAddress.equals(derivedAddress, ignoreCase = true)) {
                "Wallet address metadata does not match the decrypted recovery phrase"
            }
            check(expectedSender.matches(Regex("^0x[0-9a-fA-F]{40}$")) &&
                expectedSender.equals(derivedAddress, ignoreCase = true)) {
                "The reviewed sender address does not match the unlocked wallet"
            }
            return if (fundbToken) {
                BscTestnetTransactionSigner.signSponsoredFundbTransfer(
                    phrase, chainId, recipient, nonce, gasLimit, amountRaw
                )
            } else {
                BscTestnetTransactionSigner.signSponsoredNativeTransfer(
                    phrase, chainId, recipient, nonce, gasLimit, amountRaw
                )
            }
        } finally { secret.fill(0); password.fill(0.toChar()) }
    }

    @Synchronized
    fun hasBiometricUnlock(): Boolean = biometricVault.exists()

    @Synchronized
    fun prepareBiometricEnrollment(password: CharArray): BiometricSeedVault.Pending {
        check(biometricVault.isAvailable(context)) {
            "Biometric or device-credential unlock is not available on this device"
        }
        val secret = loadOrMigrate(password)
        return try { biometricVault.prepareEncryption(secret) }
        finally { secret.fill(0) }
    }

    @Synchronized
    fun completeBiometricEnrollment(pending: BiometricSeedVault.Pending, cipher: javax.crypto.Cipher) {
        biometricVault.complete(pending, cipher).fill(0)
    }

    @Synchronized
    fun prepareBiometricUnlock(): BiometricSeedVault.Pending =
        biometricVault.prepareDecryption()

    @Synchronized
    fun completeBiometricUnlock(pending: BiometricSeedVault.Pending, cipher: javax.crypto.Cipher): String {
        val secret = biometricVault.complete(pending, cipher)
        try {
            val phrase = secret.toString(Charsets.UTF_8)
            require(wallet.core.jni.Mnemonic.isValid(phrase)) {
                "Biometric wallet data is invalid"
            }
            val address = HDWallet(phrase, "").getAddressForCoin(CoinType.ETHEREUM)
            check(isBscAddress(address)) { "Biometric wallet data did not derive a valid BNB address" }
            val recorded = addressStore.read()
            if (recorded == null) addressStore.write(address)
            else check(recorded.equals(address, ignoreCase = true)) {
                "Wallet address metadata does not match the biometric recovery data"
            }
            return address
        } finally { secret.fill(0) }
    }

    @Synchronized
    fun disableBiometricUnlock() {
        biometricVault.delete()
    }

    private companion object {
        val BACKUP_MAGIC = byteArrayOf(0x46, 0x42, 0x57, 0x42) // "FBWB"
        const val BACKUP_VERSION: Byte = 1
        const val BACKUP_ADDRESS_BYTES = 42
        const val BACKUP_HEADER_BYTES = 5
    }

    private fun isBscAddress(address: String): Boolean =
        address.matches(Regex("^0x[0-9a-fA-F]{40}$"))
}

/** Narrow native UI adapter; wallet secrets never cross the Android boundary. */
internal object NativeWalletCore {
    init { System.loadLibrary("TrustWalletCore") }

    private fun manager(context: Context): WalletKeyManager =
        WalletKeyManager(context, WalletProfileStore(context).activeId())

    fun hasWallet(context: Context, profileId: String): Boolean =
        WalletKeyManager(context, profileId).hasWallet()

    fun create(context: Context): WalletKeyManager.CreatedWallet =
        manager(context).prepareNewWallet()

    fun hasWallet(context: Context): Boolean = manager(context).hasWallet()

    /** Returns public identity metadata only; never decrypts or exposes wallet secrets. */
    fun savedAddress(context: Context): String? =
        WalletAddressStore(context.applicationContext, WalletProfileStore(context).activeId()).read()

    fun save(context: Context, phrase: String, password: CharArray): String =
        manager(context).saveRecoveryPhrase(phrase, password)

    fun unlock(context: Context, password: CharArray): String =
        manager(context).address(password)

    fun resetPassword(context: Context, phrase: String, newPassword: CharArray): String =
        manager(context).resetPasswordFromRecoveryPhrase(phrase, newPassword)

    fun exportEncryptedBackup(context: Context, password: CharArray): ByteArray =
        manager(context).exportEncryptedBackup(password)

    fun importEncryptedBackup(context: Context, backup: ByteArray, password: CharArray): String =
        manager(context).importEncryptedBackup(backup, password)

    fun signBscTestnetNativeTransfer(
        context: Context,
        password: CharArray,
        chainId: Long,
        expectedSender: String,
        recipient: String,
        nonce: java.math.BigInteger,
        gasPriceWei: java.math.BigInteger,
        gasLimit: Long,
        amountWei: java.math.BigInteger
    ): ByteArray = manager(context).signBscTestnetNativeTransfer(
        password, chainId, expectedSender, recipient, nonce, gasPriceWei, gasLimit, amountWei
    )

    fun signSponsoredBscTestnetTransfer(
        context: Context,
        password: CharArray,
        chainId: Long,
        expectedSender: String,
        recipient: String,
        nonce: java.math.BigInteger,
        gasLimit: Long,
        amountRaw: java.math.BigInteger,
        fundbToken: Boolean
    ): ByteArray = manager(context).signSponsoredBscTestnetTransfer(
        password, chainId, expectedSender, recipient, nonce, gasLimit, amountRaw, fundbToken
    )

    fun hasBiometricUnlock(context: Context): Boolean =
        manager(context).hasBiometricUnlock()

    fun prepareBiometricUnlock(context: Context): BiometricSeedVault.Pending =
        manager(context).prepareBiometricUnlock()

    fun completeBiometricUnlock(context: Context, pending: BiometricSeedVault.Pending, cipher: javax.crypto.Cipher): String =
        manager(context).completeBiometricUnlock(pending, cipher)

    fun prepareBiometricEnrollment(context: Context, password: CharArray): BiometricSeedVault.Pending =
        manager(context).prepareBiometricEnrollment(password)

    fun completeBiometricEnrollment(context: Context, pending: BiometricSeedVault.Pending, cipher: javax.crypto.Cipher) =
        manager(context).completeBiometricEnrollment(pending, cipher)

    fun disableBiometricUnlock(context: Context) =
        manager(context).disableBiometricUnlock()

    fun validateAndDeriveAddress(phrase: String): String {
        val normalized = BIP39PhraseNormalizer.normalize(phrase)
        BIP39PhraseNormalizer.requireValidEnglishMnemonic(normalized)
        val wallet = HDWallet(normalized, "")
        val address = wallet.getAddressForCoin(CoinType.ETHEREUM)
        require(address.matches(Regex("^0x[0-9a-fA-F]{40}$"))) {
            "Could not derive a valid BNB Smart Chain address"
        }
        return address
    }
}
