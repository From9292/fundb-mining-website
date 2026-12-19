const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('./withdrawal-rules');

const UNIT = 10n ** 18n;
const NOW = new Date('2026-12-15T09:00:00.000Z');

test('uses only the explicitly selected FundB testnet contract', () => {
  assert.equal(rules.CONTRACT_ADDRESS, '0x6903A593920F9aA15D0673048A4D4eb40c5eE827');
  assert.equal(rules.CHAIN_ID, 97);
});

test('parses and formats 18-decimal token units without floating point', () => {
  assert.equal(rules.parseTokenAmount('21.000000000000000001'), 21n * UNIT + 1n);
  assert.equal(rules.formatTokenAmount(21n * UNIT + 1n), '21.000000000000000001');
});

test('rejects exponent notation, negatives and more than 18 decimals', () => {
  for (const value of ['1e3', '-1', '1.0000000000000000001', 'NaN', '']) {
    assert.throws(() => rules.parseTokenAmount(value), { code: 'INVALID_AMOUNT' });
  }
});

test('requires a valid EVM destination address', () => {
  assert.equal(rules.normalizeAddress('0xeccfc01cbf7dcbfad98f87485361f70c8080e833'),
    '0xeccfc01cbf7dcbfad98f87485361f70c8080e833');
  assert.throws(() => rules.normalizeAddress('0x123'), { code: 'INVALID_DESTINATION_ADDRESS' });
});

test('requires seven mining days, a 21 minimum, 105 maximum and available balance', () => {
  const base = { balanceRaw: (200n * UNIT).toString(), consecutiveDays: 7, now: NOW };
  assert.equal(rules.validateWithdrawal({ ...base, amount: '21' }).eligible, true);
  assert.equal(rules.validateWithdrawal({ ...base, amount: '20.99' }).code, 'WITHDRAWAL_BELOW_MINIMUM');
  assert.equal(rules.validateWithdrawal({ ...base, amount: '105.000000000000000001' }).code, 'WITHDRAWAL_ABOVE_WEEKLY_MAXIMUM');
  assert.equal(rules.validateWithdrawal({ ...base, consecutiveDays: 6, amount: '21' }).code, 'SEVEN_DAY_MINING_STREAK_REQUIRED');
  assert.equal(rules.validateWithdrawal({ ...base, balanceRaw: (20n * UNIT).toString(), amount: '21' }).code, 'INSUFFICIENT_AVAILABLE_BALANCE');
});

test('reserves the amount by reducing available balance and blocks another pending request', () => {
  const result = rules.validateWithdrawal({
    amount: '21', balanceRaw: (50n * UNIT).toString(), consecutiveDays: 7, now: NOW
  });
  assert.equal(result.nextAvailableRaw, (29n * UNIT).toString());
  assert.equal(rules.validateWithdrawal({
    amount: '21', balanceRaw: result.nextAvailableRaw, consecutiveDays: 7, now: NOW, hasPending: true
  }).code, 'WITHDRAWAL_ALREADY_PENDING');
});

test('enforces seven full days between confirmed weekly withdrawals', () => {
  const last = new Date(NOW.getTime() - 7 * 86400000 + 1).toISOString();
  assert.equal(rules.validateWithdrawal({
    amount: '21', balanceRaw: (50n * UNIT).toString(), consecutiveDays: 7,
    lastWeeklyWithdrawalAt: last, now: NOW
  }).code, 'WEEKLY_WITHDRAWAL_COOLDOWN');
});

test('zero gas or paused sponsor safely leaves payout pending', () => {
  const result = rules.getSponsorDecision({
    paused: false, allocatedRaw: (100n * UNIT).toString(),
    actualTokenBalanceRaw: (100n * UNIT).toString(), dailyLimitRaw: (100n * UNIT).toString(),
    weeklyLimitRaw: (100n * UNIT).toString(), requestedRaw: (21n * UNIT).toString(),
    sponsorGasWei: '0', minimumGasWei: '1'
  });
  assert.equal(result.allowed, false);
  assert.equal(result.status, 'PENDING_SPONSOR_FUNDS');
  assert.equal(result.reason, 'SPONSOR_GAS_BELOW_MINIMUM');
});

test('cannot pay more than the allocated reserve or actual wallet token balance', () => {
  const result = rules.getSponsorDecision({
    paused: false, allocatedRaw: (20n * UNIT).toString(),
    actualTokenBalanceRaw: (200n * UNIT).toString(), dailyLimitRaw: (200n * UNIT).toString(),
    weeklyLimitRaw: (200n * UNIT).toString(), requestedRaw: (21n * UNIT).toString(),
    sponsorGasWei: '2', minimumGasWei: '1'
  });
  assert.equal(result.allowed, false);
  assert.equal(result.reason, 'INSUFFICIENT_FUNDB_RESERVE');
});

test('enforces daily and weekly global payout ceilings', () => {
  const common = {
    paused: false, allocatedRaw: (1000n * UNIT).toString(),
    actualTokenBalanceRaw: (1000n * UNIT).toString(),
    dailyLimitRaw: (25n * UNIT).toString(), dailySpentRaw: (10n * UNIT).toString(),
    weeklyLimitRaw: (30n * UNIT).toString(), weeklySpentRaw: (10n * UNIT).toString(),
    requestedRaw: (21n * UNIT).toString(), sponsorGasWei: '2', minimumGasWei: '1'
  };
  assert.equal(rules.getSponsorDecision(common).reason, 'DAILY_PAYOUT_LIMIT_REACHED');
  assert.equal(rules.getSponsorDecision({ ...common, dailyLimitRaw: (100n * UNIT).toString() }).reason,
    'WEEKLY_PAYOUT_LIMIT_REACHED');
});

test('only allows safe payout status transitions', () => {
  assert.equal(rules.canTransition('PENDING', 'PROCESSING'), true);
  assert.equal(rules.canTransition('PROCESSING', 'CONFIRMED'), true);
  assert.equal(rules.canTransition('CONFIRMED', 'PROCESSING'), false);
  assert.equal(rules.canTransition('FAILED', 'CONFIRMED'), false);
});


test('central economics configuration is the source for network, token and proposed policy values', () => {
  const economics = require('./fundb-economics');
  assert.equal(economics.TOKEN_DECIMALS, 18);
  assert.equal(economics.TESTNET_CHAIN_ID, 97);
  assert.equal(economics.TESTNET_TOKEN_CONTRACT, rules.CONTRACT_ADDRESS);
  assert.equal(economics.MINIMUM_WITHDRAWAL_RAW, rules.MIN_WITHDRAWAL);
  assert.equal(economics.MAXIMUM_WITHDRAWAL_RAW, rules.MAX_WITHDRAWAL);
  assert.equal(economics.REQUIRED_CONSECUTIVE_MINING_DAYS, rules.REQUIRED_CONSECUTIVE_MINING_DAYS);
  assert.equal(economics.WITHDRAWAL_COOLDOWN_HOURS, rules.WITHDRAWAL_COOLDOWN_HOURS);
  assert.equal(economics.MINING_SESSION_SECONDS, 86400);
  assert.equal(economics.MINING_SESSION_REWARD_RAW, 3n * UNIT);
  assert.equal(economics.PROPOSED_TOTAL_SUPPLY_RAW, 10_000_000_000n * UNIT);
  assert.equal(economics.COMMUNITY_ALLOCATION_MIN_BPS, 3500);
  assert.equal(economics.COMMUNITY_ALLOCATION_MAX_BPS, 4000);
});

test('withdrawal cooldown permits exactly 168 hours and rejects one millisecond early', () => {
  const common = {
    amount: '21', balanceRaw: (50n * UNIT).toString(),
    consecutiveDays: rules.REQUIRED_CONSECUTIVE_MINING_DAYS, now: NOW
  };
  const justEarly = new Date(NOW.getTime() - rules.WITHDRAWAL_COOLDOWN_HOURS * 3600000 + 1).toISOString();
  const exactBoundary = new Date(NOW.getTime() - rules.WITHDRAWAL_COOLDOWN_HOURS * 3600000).toISOString();
  assert.equal(rules.validateWithdrawal({ ...common, lastWeeklyWithdrawalAt: justEarly }).code, 'WEEKLY_WITHDRAWAL_COOLDOWN');
  assert.equal(rules.validateWithdrawal({ ...common, lastWeeklyWithdrawalAt: exactBoundary }).eligible, true);
});
