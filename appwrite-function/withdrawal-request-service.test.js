'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createWithdrawalRequest, TOKEN_CONTRACT } = require('./withdrawal-request-service');

function makeStore(overrides = {}) {
  const state = {
    ledger: {
      userId: 'user-1',
      balanceUnits: '100000000000000000000',
      balanceMigrationStatus: 'VERIFIED',
      reservedWithdrawalUnits: '0',
      consecutiveDays: 7,
      lastClaimAt: '2026-12-15T08:00:00.000Z',
      lastWeeklyWithdrawalAt: null,
      externalBscAddress: '0x1111111111111111111111111111111111111111',
      activeWithdrawalRequestId: null
    },
    treasury: {
      featureEnabled: true,
      allocationUnits: '1000000000000000000000',
      paidUnits: '0',
      reservedUnits: '0',
      dailyCapUnits: '500000000000000000000',
      dailyPaidUnits: '0',
      dailyReservedUnits: '0',
      weeklyCapUnits: '1000000000000000000000',
      weeklyPaidUnits: '0',
      weeklyReservedUnits: '0'
    },
    requests: new Map(),
    audits: []
  };
  let tail = Promise.resolve();
  const store = {
    state,
    async runSerializable(callback) {
      let release;
      const previous = tail;
      tail = new Promise(resolve => { release = resolve; });
      await previous;
      try {
        return await callback({
          getRequestByIdempotencyKey: async key => state.requests.get(key) || null,
          getLedgerByUserId: async id => id === state.ledger.userId ? { ...state.ledger } : null,
          getTreasuryControl: async () => ({ ...state.treasury }),
          updateLedger: async (id, patch) => { assert.equal(id, state.ledger.userId); Object.assign(state.ledger, patch); },
          updateTreasury: async (_id, patch) => Object.assign(state.treasury, patch),
          createWithdrawalRequest: async (id, row) => {
            if (state.requests.has(row.idempotencyKey)) {
              const error = new Error('unique idempotency conflict'); error.code = 'CONFLICT'; throw error;
            }
            state.requests.set(row.idempotencyKey, { $id: id, ...row });
          },
          createWithdrawalAudit: async (_id, row) => state.audits.push(row)
        });
      } finally { release(); }
    },
    ...overrides
  };
  return store;
}

const baseInput = {
  authenticatedUserId: 'user-1',
  amount: '21',
  idempotencyKey: 'fundb-client-request-0001',
  now: '2026-12-15T09:00:00.000Z'
};

test('creates one exact-unit request and reserves both user and treasury balances', async () => {
  const store = makeStore();
  const result = await createWithdrawalRequest({ store, ...baseInput, now: '2026-12-15T09:00:00.000Z' });
  assert.equal(result.created, true);
  assert.equal(result.request.amountUnits, '21000000000000000000');
  assert.equal(result.request.chainId, 97);
  assert.equal(result.request.tokenContract, TOKEN_CONTRACT);
  assert.equal(store.state.ledger.reservedWithdrawalUnits, '21000000000000000000');
  assert.equal(store.state.treasury.reservedUnits, '21000000000000000000');
  assert.equal(store.state.audits.length, 1);
});

test('same idempotency key returns the original request without reserving twice', async () => {
  const store = makeStore();
  const first = await createWithdrawalRequest({ store, ...baseInput });
  const second = await createWithdrawalRequest({ store, ...baseInput });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(first.request.$id, second.request.$id);
  assert.equal(store.state.ledger.reservedWithdrawalUnits, '21000000000000000000');
});

test('rejects reuse of an idempotency key with a different amount', async () => {
  const store = makeStore();
  await createWithdrawalRequest({ store, ...baseInput });
  await assert.rejects(
    createWithdrawalRequest({ store, ...baseInput, amount: '22' }),
    { code: 'IDEMPOTENCY_KEY_REUSED' }
  );
});

test('serializes simultaneous requests so the same available balance cannot be reserved twice', async () => {
  const store = makeStore();
  const inputs = [baseInput, { ...baseInput, idempotencyKey: 'fundb-client-request-0002' }];
  const outcomes = await Promise.allSettled(inputs.map(input =>
    createWithdrawalRequest({ store, ...input, amount: '60' })
  ));
  assert.equal(outcomes.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(outcomes.filter(x => x.status === 'rejected').length, 1);
  assert.equal(store.state.ledger.reservedWithdrawalUnits, '60000000000000000000');
  assert.equal(store.state.treasury.reservedUnits, '60000000000000000000');
});

test('rejects if exact integer balance units are absent; never falls back to legacy double', async () => {
  const store = makeStore();
  store.state.ledger.balanceUnits = undefined;
  await assert.rejects(createWithdrawalRequest({ store, ...baseInput }), { code: 'INVALID_EXACT_BALANCE' });
});

test('rejects an unregistered or malformed destination wallet', async () => {
  const store = makeStore();
  store.state.ledger.externalBscAddress = '';
  await assert.rejects(createWithdrawalRequest({ store, ...baseInput }), { code: 'INVALID_DESTINATION_ADDRESS' });
});

test('rejects when another withdrawal is already active', async () => {
  const store = makeStore();
  store.state.ledger.activeWithdrawalRequestId = 'existing-request';
  await assert.rejects(createWithdrawalRequest({ store, ...baseInput }), { code: 'WITHDRAWAL_ALREADY_PENDING' });
});

test('feature remains closed unless treasury explicitly enables it', async () => {
  const store = makeStore();
  store.state.treasury.featureEnabled = false;
  await assert.rejects(createWithdrawalRequest({ store, ...baseInput }), { code: 'WITHDRAWALS_NOT_ENABLED' });
});

test('rejects requests above the configured daily cap', async () => {
  const store = makeStore();
  store.state.treasury.dailyCapUnits = '20000000000000000000';
  await assert.rejects(createWithdrawalRequest({ store, ...baseInput }), { code: 'DAILY_PAYOUT_LIMIT_REACHED' });
});

test('does not accept destination address override different from registered wallet', async () => {
  const store = makeStore();
  await assert.rejects(
    createWithdrawalRequest({ store, ...baseInput, destinationAddress: '0x2222222222222222222222222222222222222222' }),
    { code: 'DESTINATION_MISMATCH' }
  );
});

test('rejects if seven-day main mining eligibility is not met', async () => {
  const store = makeStore();
  store.state.ledger.consecutiveDays = 6;
  await assert.rejects(createWithdrawalRequest({ store, ...baseInput }), { code: 'MINING_STREAK_INCOMPLETE' });
});

test('carries unresolved daily and weekly reservations into the next cap window', async () => {
  const store = makeStore();
  store.state.treasury.dailyWindowStart = '2026-12-14T00:00:00.000Z';
  store.state.treasury.weeklyWindowStart = '2026-12-07T00:00:00.000Z';
  store.state.treasury.dailyReservedUnits = '20000000000000000000';
  store.state.treasury.weeklyReservedUnits = '20000000000000000000';
  store.state.treasury.dailyCapUnits = '40000000000000000000';
  store.state.treasury.weeklyCapUnits = '40000000000000000000';
  await assert.rejects(
    createWithdrawalRequest({ store, ...baseInput, now: '2026-12-15T09:00:00.000Z' }),
    { code: 'DAILY_PAYOUT_LIMIT_REACHED' }
  );
});

test('rejects an exact-unit balance until its migration status is verified', async () => {
  const store = makeStore();
  store.state.ledger.balanceMigrationStatus = 'UNVERIFIED';
  await assert.rejects(
    createWithdrawalRequest({ store, ...baseInput }),
    { code: 'EXACT_BALANCE_NOT_VERIFIED' }
  );
});

test('rejects a stale seven-day counter when the latest main-mining claim is outside its continuation window', async () => {
  const store = makeStore();
  store.state.ledger.lastClaimAt = '2026-12-13T08:00:00.000Z';
  await assert.rejects(createWithdrawalRequest({ store, ...baseInput }), { code: 'MINING_STREAK_STALE' });
  assert.equal(store.state.ledger.reservedWithdrawalUnits, '0');
  assert.equal(store.state.audits.length, 0);
});
