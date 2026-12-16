package com.fundb.mining

import android.content.Context
import wallet.core.jni.CoinType
import wallet.core.jni.HDWallet
import wallet.core.jni.Mnemonic

/** Native-only BIP-39 / BIP-44 lifecycle for BNB Smart Chain's Ethereum-compatible account format. */
internal class WalletKeyManager(context: Context) {
    private val vault = EncryptedSeedVault(context.applicationContext)

    init { System.loadLibrary("TrustWalletCore") }

    data class CreatedWallet(val recoveryPhrase: String, val address: String)

    /** Generates locally but does not persist until the user confirms the offline backup. */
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
    fun saveRecoveryPhrase(phraseInput: String): String {
        check(!hasWallet()) { "A wallet already exists on this device" }
        val phrase = phraseInput.trim().lowercase().replace(Regex("\\s+"), " ")
        require(Mnemonic.isValid(phrase)) { "Recovery phrase is invalid. Check all words and their order." }
        val wallet = HDWallet(phrase, "")
        val address = wallet.getAddressForCoin(CoinType.ETHEREUM)
        require(isBscAddress(address)) { "Could not derive a valid BNB-compatible address" }
        val bytes = phrase.toByteArray(Charsets.UTF_8)
        try { vault.store(bytes) } finally { bytes.fill(0) }
        return address
    }

    @Synchronized
    fun hasWallet(): Boolean {
        val bytes = vault.load() ?: return false
        bytes.fill(0)
        return true
    }

    @Synchronized
    fun address(): String? {
        val bytes = vault.load() ?: return null
        try {
            val phrase = bytes.toString(Charsets.UTF_8)
            return HDWallet(phrase, "").getAddressForCoin(CoinType.ETHEREUM).takeIf(::isBscAddress)
        } finally { bytes.fill(0) }
    }

    private fun isBscAddress(address: String): Boolean = address.matches(Regex("^0x[0-9a-fA-F]{40}$"))
}

/** Narrow native UI adapter; wallet secrets never cross the Android boundary. */
internal object NativeWalletCore {
    // Validation/import helpers can run before WalletKeyManager is constructed.
    // Load the JNI library here as well so Mnemonic/HDWallet never fail with
    // UnsatisfiedLinkError on the first invalid-phrase validation attempt.
    init { System.loadLibrary("TrustWalletCore") }

    fun create(context: Context): WalletKeyManager.CreatedWallet =
        WalletKeyManager(context).prepareNewWallet()

    fun save(context: Context, phrase: String): String =
        WalletKeyManager(context).saveRecoveryPhrase(phrase)

    fun validateAndDeriveAddress(phrase: String): String {
        val normalized = phrase.trim().lowercase().replace(Regex("\\s+"), " ")
        require(Mnemonic.isValid(normalized)) { "Invalid BIP-39 recovery phrase" }
        val wallet = HDWallet(normalized, "")
        val address = wallet.getAddressForCoin(CoinType.ETHEREUM)
        require(address.matches(Regex("^0x[0-9a-fA-F]{40}$"))) {
            "Could not derive a valid BNB Smart Chain address"
        }
        return address
    }

    fun addressForSavedWallet(context: Context): String? =
        WalletKeyManager(context).address()
}
