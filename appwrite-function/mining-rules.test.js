const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('./mining-rules');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const at = value => new Date(value);

test('first completed main mining cycle starts a streak at day one', () => {
  const result = rules.completeMainMiningCycle({
    consecutiveDays: 0,
    lastClaimAt: null,
    sessionStartTime: at('2026-01-01T00:00:00.000Z'),
    now: at('2026-01-02T00:00:00.000Z')
  });
  assert.equal(result.accepted, true);
  assert.equal(result.consecutiveDays, 1);
  assert.equal(result.withdrawalStreakComplete, false);
});

test('a session cannot be claimed before the full 24 hours expire', () => {
  const result = rules.completeMainMiningCycle({
    sessionStartTime: at('2026-01-01T00:00:00.000Z'),
    now: at('2026-01-01T23:59:59.999Z')
  });
  assert.deepEqual(result, { accepted: false, code: 'SESSION_NOT_EXPIRED' });
});

test('a shortened stored end time cannot make a session claimable early', () => {
  const result = rules.completeMainMiningCycle({
    sessionStartTime: at('2026-01-01T00:00:00.000Z'),
    sessionEndTime: at('2026-01-01T15:00:00.000Z'),
    now: at('2026-01-01T15:00:00.001Z')
  });
  assert.deepEqual(result, { accepted: false, code: 'SESSION_DURATION_INVALID' });
});

test('a next session started within 24 hours preserves the consecutive streak', () => {
  const result = rules.completeMainMiningCycle({
    consecutiveDays: 3,
    lastClaimAt: at('2026-01-04T00:00:00.000Z'),
    sessionStartTime: at('2026-01-05T00:00:00.000Z'),
    now: at('2026-01-06T00:00:00.000Z')
  });
  assert.equal(result.consecutiveDays, 4);
  assert.equal(result.streakReset, false);
});

test('missing the 24-hour next-session start window resets the streak', () => {
  const result = rules.completeMainMiningCycle({
    consecutiveDays: 6,
    lastClaimAt: at('2026-01-04T00:00:00.000Z'),
    sessionStartTime: at('2026-01-05T00:00:00.001Z'),
    now: at('2026-01-06T00:00:00.001Z')
  });
  assert.equal(result.consecutiveDays, 1);
  assert.equal(result.streakReset, true);
});

test('withdrawal requires both seven consecutive main-mining days and 21 FUNDB', () => {
  assert.equal(rules.getWithdrawalEligibility({ consecutiveDays: 7, availableBalance: 21 }).eligible, true);
  assert.equal(rules.getWithdrawalEligibility({ consecutiveDays: 6, availableBalance: 100 }).eligible, false);
  assert.equal(rules.getWithdrawalEligibility({ consecutiveDays: 7, availableBalance: 20.99 }).eligible, false);
});

test('task earnings can raise balance but cannot replace the mining streak', () => {
  const result = rules.getWithdrawalEligibility({ consecutiveDays: 0, availableBalance: 500 });
  assert.equal(result.balanceSufficient, true);
  assert.equal(result.streakComplete, false);
  assert.equal(result.eligible, false);
});

test('one withdrawal consumes the streak and requires a new seven-day run', () => {
  const result = rules.consumeWeeklyWithdrawal({
    consecutiveDays: 7,
    availableBalance: 30,
    requestedAmount: 21
  });
  assert.equal(result.accepted, true);
  assert.equal(result.nextConsecutiveDays, 0);
  assert.equal(result.nextAvailableBalance, 9);
  assert.equal(result.requiresNewSevenDayStreak, true);
});

test('withdrawal cannot exceed available balance or fall below 21 FUNDB', () => {
  assert.equal(rules.consumeWeeklyWithdrawal({ consecutiveDays: 7, availableBalance: 30, requestedAmount: 31 }).code,
    'INSUFFICIENT_AVAILABLE_BALANCE');
  assert.equal(rules.consumeWeeklyWithdrawal({ consecutiveDays: 7, availableBalance: 30, requestedAmount: 20 }).code,
    'WITHDRAWAL_BELOW_MINIMUM');
});

test('invalid server timestamps fail closed', () => {
  assert.throws(() => rules.completeMainMiningCycle({
    sessionStartTime: 'not-a-date',
    now: at('2026-01-02T00:00:00.000Z')
  }), { code: 'INVALID_MINING_TIMESTAMP' });
});

test('a new session cannot overlap the previous claimed session', () => {
  const result = rules.completeMainMiningCycle({
    consecutiveDays: 2,
    lastClaimAt: at('2026-01-04T00:00:00.000Z'),
    sessionStartTime: at('2026-01-03T23:59:59.999Z'),
    now: at('2026-01-05T00:00:00.000Z')
  });
  assert.deepEqual(result, { accepted: false, code: 'SESSION_STARTED_BEFORE_PREVIOUS_CLAIM' });
});

test('starting after the next-session deadline resets the streak before the next cycle', () => {
  const result = rules.getSessionStartDecision({
    consecutiveDays: 7,
    lastClaimAt: at('2026-01-04T00:00:00.000Z'),
    now: at('2026-01-05T00:00:00.001Z')
  });
  assert.equal(result.allowed, true);
  assert.equal(result.consecutiveDays, 0);
  assert.equal(result.streakReset, true);
});


test('future-dated last claim fails closed when starting a new session', () => {
  const result = rules.getSessionStartDecision({
    consecutiveDays: 4,
    lastClaimAt: at('2026-01-06T00:00:00.000Z'),
    now: at('2026-01-05T23:59:59.999Z')
  });
  assert.equal(result.allowed, false);
  assert.equal(result.reason, 'LAST_CLAIM_IN_FUTURE');
});

test('weekly withdrawal gate rejects a second withdrawal before seven days', () => {
  const result = rules.getWithdrawalEligibility({
    consecutiveDays: 7,
    availableBalance: 30,
    lastWeeklyWithdrawalAt: at('2026-01-01T00:00:00.000Z'),
    now: at('2026-01-07T23:59:59.999Z')
  });
  assert.equal(result.weeklyWindowPassed, false);
  assert.equal(result.eligible, false);
});

test('weekly withdrawal gate opens after seven complete days and a fresh streak', () => {
  const result = rules.getWithdrawalEligibility({
    consecutiveDays: 7,
    availableBalance: 30,
    lastWeeklyWithdrawalAt: at('2026-01-01T00:00:00.000Z'),
    now: at('2026-01-08T00:00:00.000Z')
  });
  assert.equal(result.weeklyWindowPassed, true);
  assert.equal(result.eligible, true);
});

test('future-dated withdrawal timestamp fails closed', () => {
  const result = rules.getWithdrawalEligibility({
    consecutiveDays: 7,
    availableBalance: 30,
    lastWeeklyWithdrawalAt: at('2026-01-08T00:00:00.000Z'),
    now: at('2026-01-07T00:00:00.000Z')
  });
  assert.equal(result.weeklyWindowPassed, false);
  assert.equal(result.eligible, false);
});


test('claim rejects a future-dated previous claim even if the session duration elapsed', () => {
  const result = rules.completeMainMiningCycle({
    consecutiveDays: 3,
    lastClaimAt: at('2026-01-03T00:00:00.001Z'),
    sessionStartTime: at('2026-01-02T00:00:00.000Z'),
    now: at('2026-01-03T00:00:00.000Z')
  });
  assert.deepEqual(result, { accepted: false, code: 'LAST_CLAIM_IN_FUTURE' });
});

test('a mining cycle becomes claimable at exactly 24 hours, not earlier', () => {
  const start = at('2026-01-01T00:00:00.000Z');
  const early = rules.completeMainMiningCycle({
    sessionStartTime: start,
    now: at('2026-01-01T23:59:59.999Z')
  });
  const exact = rules.completeMainMiningCycle({
    sessionStartTime: start,
    now: at('2026-01-02T00:00:00.000Z')
  });
  assert.equal(early.accepted, false);
  assert.equal(exact.accepted, true);
});


test('weekly withdrawal cannot exceed the hard 105 FUNDB maximum', () => {
  const result = rules.consumeWeeklyWithdrawal({
    consecutiveDays: 7,
    availableBalance: 1000,
    requestedAmount: 105.0001,
    now: at('2026-01-08T00:00:00.000Z')
  });
  assert.equal(result.accepted, false);
  assert.equal(result.code, 'WITHDRAWAL_ABOVE_WEEKLY_MAXIMUM');
});

test('weekly withdrawal accepts exactly 105 FUNDB but never more', () => {
  const result = rules.consumeWeeklyWithdrawal({
    consecutiveDays: 7,
    availableBalance: 1000,
    requestedAmount: 105,
    now: at('2026-01-08T00:00:00.000Z')
  });
  assert.equal(result.accepted, true);
  assert.equal(result.nextAvailableBalance, 895);
  assert.equal(rules.MAX_WITHDRAWAL_FUNDB, 105);
});

test('weekly withdrawal maximum is exposed in eligibility for clear UI limits', () => {
  const result = rules.getWithdrawalEligibility({
    consecutiveDays: 7,
    availableBalance: 1000,
    now: at('2026-01-08T00:00:00.000Z')
  });
  assert.equal(result.minimumBalance, 21);
  assert.equal(result.maximumWithdrawal, 105);
});
