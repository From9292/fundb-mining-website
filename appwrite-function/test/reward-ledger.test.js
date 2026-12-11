'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SESSION_SECONDS,
  SESSION_REWARD_MICRO,
  ILLUSTRATIVE_USD_PER_TOKEN,
  MINING_CLAIM_EVENT,
  LEDGER_COLUMNS,
  AUDIT_COLUMNS,
  calculateSessionAccrual,
  validateColumnContract
} = require('../reward-ledger');

test('reward schedule is exactly 3 tFUNDB per 86,400 seconds', () => {
  assert.equal(SESSION_SECONDS, 86400);
  assert.equal(SESSION_REWARD_MICRO, 3000000);
  assert.equal(ILLUSTRATIVE_USD_PER_TOKEN, 0.60);
  assert.equal(MINING_CLAIM_EVENT, 'SESSION_CLAIM');
  assert.deepEqual(LEDGER_COLUMNS, {
    userId: 'string', testnetBalance: 'double', sessionStartTime: 'datetime',
    sessionEndTime: 'datetime', adCompletionsToday: 'integer',
    consecutiveDays: 'integer', lastClaimAt: 'datetime'
  });
  assert.deepEqual(AUDIT_COLUMNS, {
    userId: 'string', eventType: 'string', amount: 'double', txHash: 'string', timestamp: 'datetime'
  });
});

const {
  getWithdrawalEligibility,
  consumeWeeklyWithdrawal,
  MIN_WITHDRAWAL_FUNDB
} = require('../mining-rules');

test('weekly withdrawal gate requires seven main-mining days and at least 21 tFUNDB', () => {
  const now = new Date('2026-12-11T12:00:00.000Z');
  assert.equal(MIN_WITHDRAWAL_FUNDB, 21);
  assert.equal(getWithdrawalEligibility({ consecutiveDays: 6, availableBalance: 30, now }).eligible, false);
  assert.equal(getWithdrawalEligibility({ consecutiveDays: 7, availableBalance: 20.999999, now }).eligible, false);
  assert.equal(getWithdrawalEligibility({ consecutiveDays: 7, availableBalance: 21, now }).eligible, true);
});

test('weekly withdrawal cooldown blocks early repeat requests and opens at seven full days', () => {
  const now = new Date('2026-12-11T12:00:00.000Z');
  const sixDaysAgo = '2026-12-05T12:00:00.000Z';
  const sevenDaysAgo = '2026-12-04T12:00:00.000Z';
  assert.equal(getWithdrawalEligibility({
    consecutiveDays: 7, availableBalance: 21, lastWeeklyWithdrawalAt: sixDaysAgo, now
  }).weeklyWindowPassed, false);
  assert.equal(getWithdrawalEligibility({
    consecutiveDays: 7, availableBalance: 21, lastWeeklyWithdrawalAt: sevenDaysAgo, now
  }).eligible, true);
});

test('weekly withdrawal consumption rejects under-minimum and over-balance amounts', () => {
  const now = new Date('2026-12-11T12:00:00.000Z');
  const common = { consecutiveDays: 7, availableBalance: 25, now };
  assert.equal(consumeWeeklyWithdrawal({ ...common, requestedAmount: 20 }).code, 'WITHDRAWAL_BELOW_MINIMUM');
  assert.equal(consumeWeeklyWithdrawal({ ...common, requestedAmount: 26 }).code, 'INSUFFICIENT_AVAILABLE_BALANCE');
});

test('valid weekly withdrawal reserves balance and requires a fresh seven-day streak', () => {
  const result = consumeWeeklyWithdrawal({
    consecutiveDays: 7,
    availableBalance: 25,
    requestedAmount: 21,
    now: new Date('2026-12-11T12:00:00.000Z')
  });
  assert.equal(result.accepted, true);
  assert.equal(result.nextConsecutiveDays, 0);
  assert.equal(result.nextAvailableBalance, 4);
  assert.equal(result.requiresNewSevenDayStreak, true);
});

test('weekly withdrawal gate fails closed for a future-dated prior withdrawal', () => {
  const eligibility = getWithdrawalEligibility({
    consecutiveDays: 7,
    availableBalance: 21,
    lastWeeklyWithdrawalAt: '2026-12-12T12:00:00.000Z',
    now: new Date('2026-12-11T12:00:00.000Z')
  });
  assert.equal(eligibility.weeklyWindowPassed, false);
  assert.equal(eligibility.eligible, false);
});

test('accrual is zero at session start and rejects a future start', () => {
  const start = '2026-12-11T10:00:00.000Z';
  assert.deepEqual(calculateSessionAccrual(start, '2026-12-11T10:00:00.000Z'), {
    elapsedSeconds: 0,
    earned: 0,
    earnedMicro: 0,
    remainingSeconds: 86400,
    claimable: false
  });
  assert.throws(
    () => calculateSessionAccrual(start, '2026-12-11T09:59:59.000Z'),
    error => error.code === 'INVALID_MINING_SESSION_TIME'
  );
});

test('accrual is proportional and uses integer micro-token precision', () => {
  const start = '2026-12-11T10:00:00.000Z';
  const halfway = calculateSessionAccrual(start, '2026-12-11T22:00:00.000Z');
  assert.equal(halfway.elapsedSeconds, 43200);
  assert.equal(halfway.earned, 1.5);
  assert.equal(halfway.earnedMicro, 1500000);
  assert.equal(halfway.remainingSeconds, 43200);
  assert.equal(halfway.claimable, false);
});

test('accrual caps at exactly 3 tFUNDB after 24 hours and never grows further', () => {
  const start = '2026-12-11T10:00:00.000Z';
  for (const now of [
    '2026-12-12T10:00:00.000Z',
    '2026-12-12T11:00:00.000Z',
    '2027-01-01T00:00:00.000Z'
  ]) {
    const result = calculateSessionAccrual(start, now);
    assert.equal(result.elapsedSeconds, 86400);
    assert.equal(result.earned, 3);
    assert.equal(result.earnedMicro, 3000000);
    assert.equal(result.remainingSeconds, 0);
    assert.equal(result.claimable, true);
  }
});

test('schema contract accepts only columns with exact expected types', () => {
  const table = {
    columns: [
      { key: 'userId', type: 'string' },
      { key: 'testnetBalance', type: 'double' },
      { key: 'sessionStartTime', type: 'datetime' },
      { key: 'sessionEndTime', type: 'datetime' },
      { key: 'adCompletionsToday', type: 'integer' },
      { key: 'consecutiveDays', type: 'integer' },
      { key: 'lastClaimAt', type: 'datetime' }
    ]
  };
  assert.equal(validateColumnContract(table, {
    userId: 'string',
    testnetBalance: 'double',
    sessionStartTime: 'datetime',
    sessionEndTime: 'datetime',
    adCompletionsToday: 'integer',
    consecutiveDays: 'integer',
    lastClaimAt: 'datetime'
  }), true);
});

test('schema contract fails closed when metadata is absent', () => {
  assert.throws(
    () => validateColumnContract({ name: 'users_ledger' }, { userId: 'string' }),
    error => error.code === 'REWARD_SCHEMA_UNAVAILABLE'
  );
});

test('schema contract reports missing or wrongly typed columns', () => {
  assert.throws(
    () => validateColumnContract({
      columns: [
        { key: 'userId', type: 'string' },
        { key: 'testnetBalance', type: 'string' }
      ]
    }, { userId: 'string', testnetBalance: 'double', lastClaimAt: 'datetime' }),
    error => error.code === 'REWARD_SCHEMA_MISMATCH' &&
      error.missingColumns.includes('lastClaimAt') &&
      error.mismatchedColumns.some(column => column.name === 'testnetBalance')
  );
});
