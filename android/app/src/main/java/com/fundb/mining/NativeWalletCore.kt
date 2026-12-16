package com.fundb.mining

import android.content.Context
import wallet.core.jni.CoinType
import wallet.core.jni.HDWallet
import wallet.core.jni.Mnemonic

/**
 * Native-only BIP-39 wallet operations.
 * Recovery material is never passed to the WebView, Appwrite, logs or analytics.
 */
internal object NativeWalletCore {
    init {
        System.loadLibrary("TrustWalletCore")
    }

    data class NewWallet(val recoveryPhrase: String, val address: String)

    fun create(): NewWallet {
        val wallet = HDWallet(128, "")
        val phrase = wallet.mnemonic()
        require(Mnemonic.isValid(phrase)) { "Wallet library returned an invalid recovery phrase" }
        val address = wallet.getAddressForCoin(CoinType.ETHEREUM)
        require(address.matches(Regex("^0x[a-fA-F0-9]{40}$"))) { "Wallet library returned an invalid BSC address" }
        return NewWallet(phrase, address)
    }

    fun validateAndDeriveAddress(recoveryPhrase: String): String {
        val normalized = recoveryPhrase.trim().lowercase().replace(Regex("\\s+"), " ")
        require(Mnemonic.isValid(normalized)) { "Recovery phrase is not a valid BIP-39 phrase" }
        val wallet = HDWallet(normalized, "")
        val address = wallet.getAddressForCoin(CoinType.ETHEREUM)
        require(address.matches(Regex("^0x[a-fA-F0-9]{40}$"))) { "Could not derive a valid BSC address" }
        return address
    }

    fun save(context: Context, recoveryPhrase: String) {
        val bytes = recoveryPhrase.toByteArray(Charsets.UTF_8)
        try {
            EncryptedSeedVault(context).store(bytes)
        } finally {
            bytes.fill(0)
        }
    }

    fun addressForSavedWallet(context: Context): String? {
        val bytes = EncryptedSeedVault(context).load() ?: return null
        try {
            val phrase = String(bytes, Charsets.UTF_8)
            return validateAndDeriveAddress(phrase)
        } finally {
            bytes.fill(0)
        }
    }

    fun hasSavedWallet(context: Context): Boolean =
        addressForSavedWallet(context) != null
}
