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
  return { $id: id, statusCode: 'QUEUED', amountUnits: amount, createdAt };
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
