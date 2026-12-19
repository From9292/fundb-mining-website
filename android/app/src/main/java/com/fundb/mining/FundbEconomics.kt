package com.fundb.mining

/**
 * Android-side source of truth for FundB's currently approved BSC Testnet
 * identity and proposed programme parameters. Proposed tokenomics values are
 * informational only and never authorize minting, rewards or withdrawals.
 */
internal object FundbEconomics {
    const val TESTNET_CHAIN_ID = 97
    const val TESTNET_CHAIN_ID_HEX = "0x61"
    const val TESTNET_NETWORK_NAME = "BNB Smart Chain Testnet"
    const val TOKEN_SYMBOL = "tFUNDB"
    const val TOKEN_DECIMALS = 18
    const val TOKEN_CONTRACT = "0x6903a593920f9aa15d0673048a4d4eb40c5ee827"

    const val MINING_SESSION_SECONDS = 86_400
    const val BASE_SESSION_REWARD = 3.0
    const val REQUIRED_CONSECUTIVE_DAYS = 7
    const val MINIMUM_WITHDRAWAL = 21.0
    const val MAXIMUM_WITHDRAWAL = 105.0
    const val WITHDRAWAL_COOLDOWN_HOURS = 168

    const val PROPOSED_TOTAL_SUPPLY = 10_000_000_000L
    const val COMMUNITY_ALLOCATION_MIN_BPS = 3_500
    const val COMMUNITY_ALLOCATION_MAX_BPS = 4_000
}
