package com.fundb.mining

import android.content.Context
import wallet.core.jni.CoinType
import wallet.core.jni.HDWallet
import wallet.core.jni.Mnemonic

/**
 * Native-only BIP-39 / BIP-44 wallet lifecycle for BNB Smart Chain's
 * Ethereum-compatible account format. Recovery material is encrypted at rest
 * and never sent to the WebView or backend.
 */
internal class WalletKeyManager(context: Context) {
    private val vault = EncryptedSeedVault(context.applicationContext)

    init {
        System.loadLibrary("TrustWalletCore")
    }

    data class CreatedWallet(val recoveryPhrase: String, val address: String)

    @Synchronized
    fun create(): CreatedWallet {
        check(!hasWallet()) { "A wallet already exists on this device" }
        val wallet = HDWallet(128, "")
        val phrase = wallet.mnemonic()
        check(Mnemonic.isValid(phrase)) { "Wallet library returned an invalid recovery phrase" }
        val address = wallet.getAddressForCoin(CoinType.ETHEREUM)
        check(isBscAddress(address)) { "Wallet library returned an invalid BNB-compatible address" }
        val bytes = phrase.toByteArray(Charsets.UTF_8)
        try {
            vault.store(bytes)
        } finally {
            bytes.fill(0)
        }
        return CreatedWallet(phrase, address)
    }

    @Synchronized
    fun importRecoveryPhrase(phraseInput: String): String {
        check(!hasWallet()) { "A wallet already exists on this device" }
        val phrase = phraseInput.trim().replace(Regex("\\s+"), " ")
        require(Mnemonic.isValid(phrase)) { "Recovery phrase is invalid. Check all words and their order." }
        val wallet = HDWallet(phrase, "")
        val address = wallet.getAddressForCoin(CoinType.ETHEREUM)
        require(isBscAddress(address)) { "Could not derive a valid BNB-compatible address" }
        val bytes = phrase.toByteArray(Charsets.UTF_8)
        try {
            vault.store(bytes)
        } finally {
            bytes.fill(0)
        }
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
            val wallet = HDWallet(phrase, "")
            return wallet.getAddressForCoin(CoinType.ETHEREUM)
                .takeIf(::isBscAddress)
        } finally {
            bytes.fill(0)
        }
    }

    @Synchronized
    fun deleteWallet() {
        vault.delete()
    }

    private fun isBscAddress(address: String): Boolean =
        address.matches(Regex("^0x[0-9a-fA-F]{40}$"))
}
