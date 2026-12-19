'use strict';

// Single backend source of truth for the currently approved FundB testnet
// economics and network identity. Proposed supply/allocation values are
// planning parameters only; they never authorize minting or distribution.
const TOKEN_DECIMALS = 18;
const TOKEN_UNIT = 10n ** BigInt(TOKEN_DECIMALS);
const TESTNET_CHAIN_ID = 97;
const TESTNET_NETWORK_NAME = 'BNB Smart Chain Testnet';
const TESTNET_TOKEN_SYMBOL = 'tFUNDB';
const TESTNET_TOKEN_CONTRACT = '0x6903A593920F9aA15D0673048A4D4eb40c5eE827';

const MINING_SESSION_SECONDS = 24 * 60 * 60;
const MINING_SESSION_REWARD_RAW = 3n * TOKEN_UNIT;
const REQUIRED_CONSECUTIVE_MINING_DAYS = 7;
const MINIMUM_WITHDRAWAL_RAW = 21n * TOKEN_UNIT;
const MAXIMUM_WITHDRAWAL_RAW = 105n * TOKEN_UNIT;
const WITHDRAWAL_COOLDOWN_HOURS = 168;
const WITHDRAWAL_COOLDOWN_MS = WITHDRAWAL_COOLDOWN_HOURS * 60 * 60 * 1000;

// These are explicitly proposed tokenomics values, not a deployed mainnet
// supply, verified allocation, available treasury balance, or user entitlement.
const PROPOSED_TOTAL_SUPPLY_RAW = 10_000_000_000n * TOKEN_UNIT;
const COMMUNITY_ALLOCATION_MIN_BPS = 3500;
const COMMUNITY_ALLOCATION_MAX_BPS = 4000;

module.exports = Object.freeze({
  TOKEN_DECIMALS,
  TOKEN_UNIT,
  TESTNET_CHAIN_ID,
  TESTNET_NETWORK_NAME,
  TESTNET_TOKEN_SYMBOL,
  TESTNET_TOKEN_CONTRACT,
  MINING_SESSION_SECONDS,
  MINING_SESSION_REWARD_RAW,
  REQUIRED_CONSECUTIVE_MINING_DAYS,
  MINIMUM_WITHDRAWAL_RAW,
  MAXIMUM_WITHDRAWAL_RAW,
  WITHDRAWAL_COOLDOWN_HOURS,
  WITHDRAWAL_COOLDOWN_MS,
  PROPOSED_TOTAL_SUPPLY_RAW,
  COMMUNITY_ALLOCATION_MIN_BPS,
  COMMUNITY_ALLOCATION_MAX_BPS
});
