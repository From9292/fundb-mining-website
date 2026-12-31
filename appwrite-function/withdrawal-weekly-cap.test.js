'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rollingWeeklyUsage, validateWeeklyLimit, MAX_WEEKLY_UNITS } = require('./withdrawal-weekly-cap');

const NOW = new Date('2026-12-31T12:00:00.000Z');
const unit = 1000000000000000000n;
function row(statusCode, amount, timestamp, id) {
  return {
    $id: id || statusCode,
    statusCode,
    amountUnits: String(BigInt(amount) * unit),
    ...(statusCode === 'CONFIRMED' ? { confirmedAt: timestamp } : { createdAt: timestamp })
  };
}

test('counts confirmed withdrawals inside the rolling seven-day window', () => {
  const usage = rollingWeeklyUsage([
    row('CONFIRMED', 63, '2026-12-28T10:00:00.000Z'),
    row('CONFIRMED', 21, '2026-12-25T10:00:00.000Z'),
    row('CONFIRMED', 21, '2026-12-24T12:00:00.000Z')
  ], NOW);
  assert.equal(usage.usedUnits, 105n * unit);
  assert.equal(usage.remainingUnits, 0n);
});

test('excludes confirmed withdrawals older than seven days and failed or cancelled attempts', () => {
  const usage = rollingWeeklyUsage([
    row('CONFIRMED', 105, '2026-12-23T11:59:59.999Z'),
    row('FAILED', 105, '2026-12-30T10:00:00.000Z'),
    row('CANCELLED', 21, '2026-12-30T11:00:00.000Z')
  ], NOW);
  assert.equal(usage.usedUnits, 0n);
});

test('includes pending and processing reservations in the weekly user cap', () => {
  const usage = rollingWeeklyUsage([
    row('CONFIRMED', 63, '2026-12-28T10:00:00.000Z'),
    row('PENDING', 21, '2026-12-30T10:00:00.000Z'),
    row('PROCESSING', 21, '2026-12-31T10:00:00.000Z')
  ], NOW);
  assert.equal(usage.usedUnits, 105n * unit);
  assert.equal(usage.remainingUnits, 0n);
});

test('allows a request only when confirmed plus pending plus requested is at most 105 FUNDB', () => {
  const history = [
    row('CONFIRMED', 84, '2026-12-28T10:00:00.000Z')
  ];
  assert.equal(validateWeeklyLimit(history, String(21n * unit), NOW).eligible, true);
  const rejected = validateWeeklyLimit(history, String(22n * unit), NOW);
  assert.equal(rejected.eligible, false);
  assert.equal(rejected.code, 'WITHDRAWAL_ABOVE_WEEKLY_MAXIMUM');
});

test('fails closed on malformed timestamps, amounts and unknown states', () => {
  assert.throws(() => rollingWeeklyUsage([{ statusCode: 'CONFIRMED', confirmedAt: 'not-a-time', amountUnits: '21000000000000000000' }], NOW),
    error => error.code === 'WITHDRAWAL_HISTORY_TIMESTAMP_INVALID');
  assert.throws(() => rollingWeeklyUsage([{ statusCode: 'CONFIRMED', confirmedAt: '2026-12-30T10:00:00Z', amountUnits: '21.0' }], NOW),
    error => error.code === 'WITHDRAWAL_HISTORY_AMOUNT_INVALID');
  assert.throws(() => rollingWeeklyUsage([{ statusCode: 'UNKNOWN', amountUnits: '1', createdAt: '2026-12-30T10:00:00Z' }], NOW),
    error => error.code === 'WITHDRAWAL_HISTORY_STATUS_INVALID');
  assert.equal(MAX_WEEKLY_UNITS, 105n * unit);
});

test('conservatively counts legacy confirmed rows with no timestamp as current-week usage', () => {
  const usage = rollingWeeklyUsage([
    { statusCode: 'CONFIRMED', amountUnits: String(21n * unit) }
  ], NOW);
  assert.equal(usage.usedUnits, 21n * unit);
  assert.equal(usage.remainingUnits, 84n * unit);
});
