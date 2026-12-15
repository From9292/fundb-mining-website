'use strict';

// Pure withdrawal policy. Amounts are represented as integer 18-decimal token units;
// JavaScript floating-point values are never used for on-chain token arithmetic.
const DECIMALS = 18;
const UNIT = 10n ** 18n;
const MIN_WITHDRAWAL = 21n * UNIT;
const MAX_WITHDRAWAL = 105n * UNIT;
const CONTRACT_ADDRESS = '0x6903A593920F9aA15D0673048A4D4eb40c5eE827';
const CHAIN_ID = 97;
const STATUSES = Object.freeze([
  'PENDING', 'PENDING_SPONSOR_FUNDS', 'PROCESSING',
  'CONFIRMED', 'FAILED', 'CANCELLED'
]);
const TERMINAL = new Set(['CONFIRMED', 'FAILED', 'CANCELLED']);

function parseTokenAmount(value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw Object.assign(new TypeError('Withdrawal amount must be a decimal string.'), { code: 'INVALID_AMOUNT' });
  }
  const input = String(value).trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/.test(input)) {
    throw Object.assign(new TypeError('Withdrawal amount must be a positive decimal with at most 18 places.'), { code: 'INVALID_AMOUNT' });
  }
  const [whole, fraction = ''] = input.split('.');
  return BigInt(whole) * UNIT + BigInt((fraction + '0'.repeat(DECIMALS)).slice(0, DECIMALS));
}

function formatTokenAmount(raw) {
  const amount = BigInt(raw);
  if (amount < 0n) throw new RangeError('Token amount cannot be negative.');
  const whole = amount / UNIT;
  const fraction = (amount % UNIT).toString().padStart(DECIMALS, '0').replace(/0+$/, '');
  return fraction ? whole.toString() + '.' + fraction : whole.toString();
}

function normalizeAddress(value) {
  const address = String(value || '').trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(address)) {
    throw Object.assign(new TypeError('Enter a valid BNB Smart Chain wallet address.'), { code: 'INVALID_DESTINATION_ADDRESS' });
  }
  return address;
}

function validateWithdrawal({ amount, balanceRaw, consecutiveDays, lastWeeklyWithdrawalAt, now = new Date(), hasPending = false }) {
  const requested = parseTokenAmount(amount);
  const available = BigInt(balanceRaw);
  const current = new Date(now).getTime();
  if (!Number.isFinite(current)) throw Object.assign(new TypeError('Invalid server time.'), { code: 'INVALID_SERVER_TIME' });
  if (hasPending) return { eligible: false, code: 'WITHDRAWAL_ALREADY_PENDING' };
  if (!Number.isInteger(Number(consecutiveDays)) || Number(consecutiveDays) < 7) {
    return { eligible: false, code: 'SEVEN_DAY_MINING_STREAK_REQUIRED' };
  }
  if (lastWeeklyWithdrawalAt) {
    const previous = new Date(lastWeeklyWithdrawalAt).getTime();
    if (!Number.isFinite(previous) || previous > current || current - previous < 7 * 86400000) {
      return { eligible: false, code: 'WEEKLY_WITHDRAWAL_COOLDOWN' };
    }
  }
  if (requested < MIN_WITHDRAWAL) return { eligible: false, code: 'WITHDRAWAL_BELOW_MINIMUM' };
  if (requested > MAX_WITHDRAWAL) return { eligible: false, code: 'WITHDRAWAL_ABOVE_WEEKLY_MAXIMUM' };
  if (available < requested) return { eligible: false, code: 'INSUFFICIENT_AVAILABLE_BALANCE' };
  return { eligible: true, requestedRaw: requested.toString(), nextAvailableRaw: (available - requested).toString() };
}

function getSponsorDecision({ paused = true, pauseReason = '', allocatedRaw = '0', actualTokenBalanceRaw = '0',
  reservedRaw = '0', dailyLimitRaw = '0', dailySpentRaw = '0', weeklyLimitRaw = '0',
  weeklySpentRaw = '0', requestedRaw = '0', sponsorGasWei = '0', minimumGasWei = '0' }) {
  const values = [allocatedRaw, actualTokenBalanceRaw, reservedRaw, dailyLimitRaw, dailySpentRaw,
    weeklyLimitRaw, weeklySpentRaw, requestedRaw, sponsorGasWei, minimumGasWei].map(v => BigInt(v));
  const [allocated, actual, reserved, dailyLimit, dailySpent, weeklyLimit, weeklySpent, requested, gas, minGas] = values;
  if (paused) return { allowed: false, status: 'PENDING_SPONSOR_FUNDS', reason: pauseReason || 'PAYOUTS_PAUSED' };
  if (gas < minGas) return { allowed: false, status: 'PENDING_SPONSOR_FUNDS', reason: 'SPONSOR_GAS_BELOW_MINIMUM' };
  if (requested <= 0n || requested > allocated || requested > actual || reserved + requested > allocated || reserved + requested > actual) {
    return { allowed: false, status: 'PENDING_SPONSOR_FUNDS', reason: 'INSUFFICIENT_FUNDB_RESERVE' };
  }
  if (dailySpent + requested > dailyLimit) return { allowed: false, status: 'PENDING_SPONSOR_FUNDS', reason: 'DAILY_PAYOUT_LIMIT_REACHED' };
  if (weeklySpent + requested > weeklyLimit) return { allowed: false, status: 'PENDING_SPONSOR_FUNDS', reason: 'WEEKLY_PAYOUT_LIMIT_REACHED' };
  return { allowed: true, status: 'PROCESSING', reason: 'SPONSOR_READY' };
}

function canTransition(from, to) {
  const allowed = {
    PENDING: ['PENDING_SPONSOR_FUNDS', 'PROCESSING', 'CANCELLED', 'FAILED'],
    PENDING_SPONSOR_FUNDS: ['PROCESSING', 'CANCELLED', 'FAILED'],
    PROCESSING: ['CONFIRMED', 'FAILED', 'PENDING_SPONSOR_FUNDS']
  };
  return (allowed[from] || []).includes(to) && (STATUSES.includes(to)) && !(TERMINAL.has(from));
}

module.exports = {
  DECIMALS, UNIT, MIN_WITHDRAWAL, MAX_WITHDRAWAL, CONTRACT_ADDRESS, CHAIN_ID,
  STATUSES, parseTokenAmount, formatTokenAmount, normalizeAddress,
  validateWithdrawal, getSponsorDecision, canTransition
};
