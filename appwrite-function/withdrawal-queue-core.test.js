'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { planFifoReservations, treasurySnapshot } = require('./withdrawal-queue-core');

const treasury = {
  controlKey: 'FUNDB_WITHDRAWAL_TREASURY',
  featureEnabled: true,
  allocationUnits: '1000000000000000000000',
  paidUnits: '0',
  reservedUnits: '0',
  dailyCapUnits: '105000000000000000000',
  dailyPaidUnits: '0',
  dailyReservedUnits: '0',
  weeklyCapUnits: '500000000000000000000',
  weeklyPaidUnits: '0',
  weeklyReservedUnits: '0'
};

function queued(id, amount, createdAt) {
  return { $id: id, userId: 'user-' + id, statusCode: 'QUEUED', amountUnits: amount, createdAt };
}

test('reserves the oldest requests first within both global caps', () => {
  const result = planFifoReservations({
    treasury,
    requests: [
      queued('second', '21000000000000000000', '2026-12-31T00:01:00.000Z'),
      queued('first', '21000000000000000000', '2026-12-31T00:00:00.000Z'),
      queued('third', '21000000000000000000', '2026-12-31T00:02:00.000Z')
    ]
  });
  assert.deepEqual(result.reservations.map(item => item.requestId), ['first', 'second', 'third']);
  assert.equal(result.reservedUnits, '63000000000000000000');
});

test('does not let later smaller requests jump ahead of an older request', () => {
  const constrained = {
    ...treasury,
    dailyCapUnits: '50000000000000000000'
  };
  const result = planFifoReservations({
    treasury: constrained,
    requests: [
      queued('oldest', '105000000000000000000', '2026-12-31T00:00:00.000Z'),
      queued('later', '21000000000000000000', '2026-12-31T00:01:00.000Z')
    ]
  });
  assert.deepEqual(result.reservations, []);
  assert.equal(result.blockedByCapacity, true);
  assert.equal(result.nextRequestId, 'oldest');
});

test('enforces the daily cap even when weekly and allocation capacity remain', () => {
  const result = planFifoReservations({
    treasury: { ...treasury, dailyCapUnits: '21000000000000000000' },
    requests: [
      queued('one', '21000000000000000000', '2026-12-31T00:00:00.000Z'),
      queued('two', '21000000000000000000', '2026-12-31T00:01:00.000Z')
    ]
  });
  assert.deepEqual(result.reservations.map(item => item.requestId), ['one']);
  assert.equal(result.reservedUnits, '21000000000000000000');
});

test('fails closed when existing counters already exceed a cap', () => {
  assert.throws(
    () => treasurySnapshot({ ...treasury, weeklyReservedUnits: '500000000000000000001' }),
    error => error.code === 'TREASURY_CAPACITY_INVARIANT_FAILED'
  );
});

test('fails closed for malformed token-unit values', () => {
  assert.throws(
    () => planFifoReservations({
      treasury: { ...treasury, dailyCapUnits: '105.0' },
      requests: []
    }),
    error => error.code === 'INVALID_DAILY_CAP'
  );
});

test('enforces the 105 FUNDB rolling-week maximum cumulatively per user', () => {
  const requests = [
    { ...queued('u1-next', '21000000000000000000', '2026-12-31T00:01:00.000Z'), userId: 'user-1' },
    { ...queued('u2-full', '21000000000000000000', '2026-12-31T00:02:00.000Z'), userId: 'user-2' }
  ];
  const result = planFifoReservations({
    treasury,
    requests,
    userWeeklyUsage: { 'user-1': '84000000000000000000', 'user-2': '105000000000000000000' }
  });
  assert.deepEqual(result.reservations.map(item => item.requestId), ['u1-next']);
  assert.equal(result.reservedUnits, '21000000000000000000');
  assert.equal(result.nextRequestId, 'u2-full');
});

test('allows exactly 105 FUNDB per user but never 126 within the same rolling week', () => {
  const exact = planFifoReservations({
    treasury,
    requests: [{ ...queued('exact-cap', '21000000000000000000', '2026-12-31T00:00:00.000Z'), userId: 'user-1' }],
    userWeeklyUsage: { 'user-1': '84000000000000000000' }
  });
  assert.equal(exact.reservedUnits, '21000000000000000000');
  const over = planFifoReservations({
    treasury,
    requests: [{ ...queued('over-cap', '42000000000000000000', '2026-12-31T00:00:00.000Z'), userId: 'user-1' }],
    userWeeklyUsage: { 'user-1': '84000000000000000000' }
  });
  assert.deepEqual(over.reservations, []);
  assert.equal(over.nextRequestId, 'over-cap');
});

test('fails closed if a caller attempts to change the individual weekly cap', () => {
  assert.throws(
    () => planFifoReservations({ treasury, requests: [], userWeeklyCapUnits: '106000000000000000000' }),
    error => error.code === 'USER_WEEKLY_CAP_MUST_BE_105_FUNDB'
  );
});
