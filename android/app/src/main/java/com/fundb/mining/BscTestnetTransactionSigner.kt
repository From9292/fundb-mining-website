package com.fundb.mining

import com.google.protobuf.ByteString
import java.math.BigInteger
import wallet.core.java.AnySigner
import wallet.core.jni.CoinType
import wallet.core.jni.HDWallet
import wallet.core.jni.proto.Ethereum

/**
 * Local-only signer for a plain BNB Smart Chain TESTNET native tBNB transfer.
 * It does not access RPC, broadcast, persist, or log signed transaction bytes.
 */
internal object BscTestnetTransactionSigner {
    // Wallet Core JNI is normally loaded by NativeWalletCore during wallet unlock.
    // Load it here as well so this signer remains safe when invoked independently.
    init { System.loadLibrary("TrustWalletCore") }
    private const val CHAIN_ID = 97L
    private const val NATIVE_TRANSFER_GAS_LIMIT = 21_000L
    private val MAX_GAS_PRICE_WEI = BigInteger("1000000000000")

    fun signNativeTransfer(
        recoveryPhrase: String,
        chainId: Long,
        recipient: String,
        nonce: BigInteger,
        gasPriceWei: BigInteger,
        gasLimit: Long,
        amountWei: BigInteger
    ): ByteArray {
        require(chainId == CHAIN_ID) { "Only BNB Smart Chain Testnet (chain ID 97) is supported" }
        require(recipient.matches(Regex("^0x[0-9a-fA-F]{40}$"))) { "Recipient address is invalid" }
        require(nonce.signum() >= 0 && nonce.bitLength() <= 64) { "Transaction nonce is invalid" }
        require(gasPriceWei.signum() > 0 && gasPriceWei <= MAX_GAS_PRICE_WEI) { "Testnet gas price is outside the supported safety limit" }
        require(gasLimit == NATIVE_TRANSFER_GAS_LIMIT) { "Native BNB transfers must use the fixed 21,000 gas limit" }
        require(amountWei.signum() > 0 && amountWei.bitLength() <= 256) { "Transfer amount is invalid" }

        val normalizedPhrase = recoveryPhrase.trim().lowercase().replace(Regex("\\s+"), " ")
        require(wallet.core.jni.Mnemonic.isValid(normalizedPhrase)) { "Stored wallet recovery material is invalid" }
        val wallet = HDWallet(normalizedPhrase, "")
        val privateKeyBytes = wallet.getKeyForCoin(CoinType.ETHEREUM).data()
        try {
            val input = Ethereum.SigningInput.newBuilder().apply {
                this.chainId = nonceBytes(BigInteger.valueOf(CHAIN_ID))
                this.nonce = nonceBytes(nonce)
                gasPrice = nonceBytes(gasPriceWei)
                this.gasLimit = nonceBytes(BigInteger.valueOf(gasLimit))
                toAddress = recipient
                transaction = Ethereum.Transaction.newBuilder().apply {
                    transfer = Ethereum.Transaction.Transfer.newBuilder().apply {
                        amount = nonceBytes(amountWei)
                    }.build()
                }.build()
                privateKey = ByteString.copyFrom(privateKeyBytes)
            }.build()
            val signed = AnySigner.sign(input, CoinType.ETHEREUM, Ethereum.SigningOutput.parser())
            val encoded = signed.encoded.toByteArray()
            check(encoded.isNotEmpty()) { "Wallet Core did not produce a signed testnet transaction" }
            return encoded
        } finally {
            privateKeyBytes.fill(0)
        }
    }

    /** EIP-155 legacy transaction signed with zero gas price for BNB Chain's EOA paymaster. */
    fun signSponsoredNativeTransfer(
        recoveryPhrase: String,
        chainId: Long,
        recipient: String,
        nonce: BigInteger,
        gasLimit: Long,
        amountWei: BigInteger
    ): ByteArray = signSponsoredTransaction(
        recoveryPhrase, chainId, recipient, nonce, gasLimit, amountWei, tokenContract = null
    )

    /** FUNDB ERC-20 transfer; only the fixed testnet contract is accepted. */
    fun signSponsoredFundbTransfer(
        recoveryPhrase: String,
        chainId: Long,
        recipient: String,
        nonce: BigInteger,
        gasLimit: Long,
        amountRaw: BigInteger
    ): ByteArray = signSponsoredTransaction(
        recoveryPhrase, chainId, recipient, nonce, gasLimit, amountRaw,
        tokenContract = "0x6903A593920F9aA15D0673048A4D4eb40c5eE827"
    )

    private fun signSponsoredTransaction(
        recoveryPhrase: String,
        chainId: Long,
        recipient: String,
        nonce: BigInteger,
        gasLimit: Long,
        amount: BigInteger,
        tokenContract: String?
    ): ByteArray {
        require(chainId == CHAIN_ID) { "Only BNB Smart Chain Testnet (chain ID 97) is supported" }
        require(recipient.matches(Regex("^0x[0-9a-fA-F]{40}$"))) { "Recipient address is invalid" }
        require(nonce.signum() >= 0 && nonce.bitLength() <= 64) { "Transaction nonce is invalid" }
        require(gasLimit in if (tokenContract == null) 21_000L..21_000L else 50_000L..150_000L) {
            "Sponsored transaction gas limit is outside FundB's safety bounds"
        }
        require(amount.signum() > 0 && amount.bitLength() <= 256) { "Transfer amount is invalid" }
        val normalizedPhrase = recoveryPhrase.trim().lowercase().replace(Regex("\\s+"), " ")
        require(wallet.core.jni.Mnemonic.isValid(normalizedPhrase)) { "Stored wallet recovery material is invalid" }
        val wallet = HDWallet(normalizedPhrase, "")
        val privateKeyBytes = wallet.getKeyForCoin(CoinType.ETHEREUM).data()
        try {
            val input = Ethereum.SigningInput.newBuilder().apply {
                this.chainId = nonceBytes(BigInteger.valueOf(CHAIN_ID))
                this.nonce = nonceBytes(nonce)
                gasPrice = ByteString.EMPTY
                this.gasLimit = nonceBytes(BigInteger.valueOf(gasLimit))
                toAddress = tokenContract ?: recipient
                transaction = Ethereum.Transaction.newBuilder().apply {
                    if (tokenContract == null) {
                        transfer = Ethereum.Transaction.Transfer.newBuilder().apply {
                            this.amount = nonceBytes(amount)
                        }.build()
                    } else {
                        erc20Transfer = Ethereum.Transaction.ERC20Transfer.newBuilder().apply {
                            to = recipient
                            this.amount = nonceBytes(amount)
                        }.build()
                    }
                }.build()
                privateKey = ByteString.copyFrom(privateKeyBytes)
            }.build()
            val signed = AnySigner.sign(input, CoinType.ETHEREUM, Ethereum.SigningOutput.parser())
            val encoded = signed.encoded.toByteArray()
            check(encoded.isNotEmpty()) { "Wallet Core did not produce a sponsored testnet transaction" }
            return encoded
        } finally { privateKeyBytes.fill(0) }
    }

    private fun nonceBytes(value: BigInteger): ByteString {
        require(value.signum() >= 0) { "Unsigned transaction values cannot be negative" }
        val raw = value.toByteArray()
        val unsigned = if (raw.size > 1 && raw[0] == 0.toByte()) raw.copyOfRange(1, raw.size) else raw
        return try { ByteString.copyFrom(unsigned) } finally { raw.fill(0); if (unsigned !== raw) unsigned.fill(0) }
    }
}
