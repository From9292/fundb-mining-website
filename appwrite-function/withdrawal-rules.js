'use strict';

// Pure withdrawal policy and payout state machine. No network, wallet, or Appwrite access.
// All token values are integer base units (18 decimals) represented as decimal strings.

const TOKEN_DECIMALS = 18;
const TOKEN_SCALE = 10n ** 18n;
const MIN_WITHDRAWAL_UNITS = 21n * TOKEN_SCALE;
const MAX_WITHDRAWAL_UNITS = 105n * TOKEN_SCALE;
const REQUIRED_STREAK_DAYS = 7;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const STATUS = Object.freeze({
  PENDING: 'PENDING',
  PENDING_SPONSOR_FUNDS: 'PENDING_SPONSOR_FUNDS',
  PROCESSING: 'PROCESSING',
  CONFIRMED: 'CONFIRMED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED'
});

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function parseUnits(value, fieldName = 'amount') {
  const input = String(value ?? '').trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/.test(input)) {
    fail('INVALID_TOKEN_AMOUNT', fieldName + ' must be a non-negative decimal with at most 18 places.');
  }
  const [whole, fraction = ''] = input.split('.');
  return (BigInt(whole) * TOKEN_SCALE) + BigInt((fraction + '0'.repeat(TOKEN_DECIMALS)).slice(0, TOKEN_DECIMALS));
}

function formatUnits(units) {
  const amount = BigInt(units);
  if (amount < 0n) fail('INVALID_TOKEN_UNITS', 'Token units cannot be negative.');
  const whole = amount / TOKEN_SCALE;
  const fraction = (amount % TOKEN_SCALE).toString().padStart(TOKEN_DECIMALS, '0').replace(/0+$/, '');
  return fraction ? whole.toString() + '.' + fraction : whole.toString();
}

function asUnits(value, fieldName) {
  const raw = String(value ?? '0');
  if (!/^(?:0|[1-9]\d*)$/.test(raw)) fail('INVALID_TOKEN_UNITS', fieldName + ' must be an integer unit string.');
  return BigInt(raw);
}

function evaluateRequest({ requestedAmount, ledgerBalance, reservedBalance = '0',
  consecutiveDays = 0, lastClaimAt = null, lastWeeklyWithdrawalAt = null, now = new Date() }) {
  const amountUnits = typeof requestedAmount === 'bigint' ? requestedAmount : parseUnits(requestedAmount, 'requestedAmount');
  const balanceUnits = typeof ledgerBalance === 'bigint' ? ledgerBalance : parseUnits(ledgerBalance, 'ledgerBalance');
  const reservedUnits = asUnits(reservedBalance, 'reservedBalance');
  const currentTime = new Date(now).getTime();
  if (!Number.isFinite(currentTime)) fail('INVALID_SERVER_TIME', 'Server time is invalid.');
  if (!Number.isInteger(consecutiveDays) || consecutiveDays < REQUIRED_STREAK_DAYS) {
    return { accepted: false, code: 'MINING_STREAK_INCOMPLETE' };
  }
  // A stored streak count alone can become stale if the user stops mining.
  // The latest completed main-mining claim must still be within the 24-hour
  // window in which the next session must begin, and cannot be future-dated.
  if (!lastClaimAt) return { accepted: false, code: 'MINING_STREAK_STALE' };
  const latestClaim = new Date(lastClaimAt).getTime();
  if (!Number.isFinite(latestClaim) || latestClaim > currentTime ||
      currentTime - latestClaim > 24 * 60 * 60 * 1000) {
    return { accepted: false, code: 'MINING_STREAK_STALE' };
  }
  if (lastWeeklyWithdrawalAt) {
    const previous = new Date(lastWeeklyWithdrawalAt).getTime();
    if (!Number.isFinite(previous) || previous > currentTime || currentTime - previous < WEEK_MS) {
      return { accepted: false, code: 'WEEKLY_WITHDRAWAL_COOLDOWN' };
    }
  }
  if (amountUnits < MIN_WITHDRAWAL_UNITS) return { accepted: false, code: 'WITHDRAWAL_BELOW_MINIMUM' };
  if (amountUnits > MAX_WITHDRAWAL_UNITS) return { accepted: false, code: 'WITHDRAWAL_ABOVE_WEEKLY_MAXIMUM' };
  if (reservedUnits > balanceUnits || amountUnits > balanceUnits - reservedUnits) {
    return { accepted: false, code: 'INSUFFICIENT_AVAILABLE_BALANCE' };
  }
  return {
    accepted: true,
    amountUnits: amountUnits.toString(),
    balanceUnits: balanceUnits.toString(),
    reservedBeforeUnits: reservedUnits.toString(),
    reservedAfterUnits: (reservedUnits + amountUnits).toString(),
    availableAfterUnits: (balanceUnits - reservedUnits - amountUnits).toString(),
    requiresFreshMiningStreak: true
  };
}

const ALLOWED_TRANSITIONS = Object.freeze({
  [STATUS.PENDING]: [STATUS.PENDING_SPONSOR_FUNDS, STATUS.PROCESSING, STATUS.CANCELLED, STATUS.FAILED],
  [STATUS.PENDING_SPONSOR_FUNDS]: [STATUS.PENDING, STATUS.PROCESSING, STATUS.CANCELLED, STATUS.FAILED],
  [STATUS.PROCESSING]: [STATUS.CONFIRMED, STATUS.FAILED, STATUS.PENDING_SPONSOR_FUNDS],
  [STATUS.CONFIRMED]: [],
  [STATUS.FAILED]: [],
  [STATUS.CANCELLED]: []
});

function transitionStatus(current, next, evidence = {}) {
  if (!Object.values(STATUS).includes(current) || !Object.values(STATUS).includes(next)) {
    fail('INVALID_WITHDRAWAL_STATUS', 'Unknown withdrawal status.');
  }
  if (!ALLOWED_TRANSITIONS[current].includes(next)) {
    fail('INVALID_WITHDRAWAL_TRANSITION', 'This withdrawal status transition is not permitted.');
  }
  if (next === STATUS.CONFIRMED) {
    if (evidence.receiptStatus !== 1 || !/^0x[a-fA-F0-9]{64}$/.test(String(evidence.transactionHash || ''))) {
      fail('UNCONFIRMED_BLOCKCHAIN_TRANSFER', 'A successful on-chain receipt and transaction hash are required before confirmation.');
    }
    if (evidence.chainId !== 97 || String(evidence.contractAddress || '').toLowerCase() !==
        '0x6903a593920f9aa15d0673048a4d4eb40c5ee827') {
      fail('WRONG_TOKEN_NETWORK', 'Confirmation does not match the approved FUNDB testnet contract and chain.');
    }
  }
  return { from: current, to: next };
}

function canSubmitPayout({ sponsorGasWei, minimumGasWei, sponsorTokenUnits, amountUnits,
  allocatedTokenUnits, paidTokenUnits, reservedTokenUnits, dailyRemainingUnits, weeklyRemainingUnits }) {
  const gas = asUnits(sponsorGasWei, 'sponsorGasWei');
  const minGas = asUnits(minimumGasWei, 'minimumGasWei');
  const token = asUnits(sponsorTokenUnits, 'sponsorTokenUnits');
  const amount = asUnits(amountUnits, 'amountUnits');
  const allocation = asUnits(allocatedTokenUnits, 'allocatedTokenUnits');
  const paid = asUnits(paidTokenUnits, 'paidTokenUnits');
  const reserved = asUnits(reservedTokenUnits, 'reservedTokenUnits');
  const daily = asUnits(dailyRemainingUnits, 'dailyRemainingUnits');
  const weekly = asUnits(weeklyRemainingUnits, 'weeklyRemainingUnits');

  if (gas < minGas) return { allowed: false, status: STATUS.PENDING_SPONSOR_FUNDS, reason: 'SPONSOR_GAS_LOW' };
  if (token < amount) return { allowed: false, status: STATUS.PENDING_SPONSOR_FUNDS, reason: 'SPONSOR_TOKEN_RESERVE_LOW' };
  if (paid + reserved + amount > allocation) return { allowed: false, status: STATUS.PENDING_SPONSOR_FUNDS, reason: 'PAYOUT_ALLOCATION_EXCEEDED' };
  if (amount > daily) return { allowed: false, status: STATUS.PENDING_SPONSOR_FUNDS, reason: 'DAILY_PAYOUT_LIMIT_REACHED' };
  if (amount > weekly) return { allowed: false, status: STATUS.PENDING_SPONSOR_FUNDS, reason: 'WEEKLY_PAYOUT_LIMIT_REACHED' };
  return { allowed: true, status: STATUS.PROCESSING, reason: 'RESERVES_SUFFICIENT' };
}

module.exports = {
  TOKEN_DECIMALS, TOKEN_SCALE, MIN_WITHDRAWAL_UNITS, MAX_WITHDRAWAL_UNITS,
  REQUIRED_STREAK_DAYS, WEEK_MS, STATUS, parseUnits, formatUnits,
  evaluateRequest, transitionStatus, canSubmitPayout
};
