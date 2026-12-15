'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppwriteWithdrawalStore, queryString } = require('./withdrawal-appwrite-store');

function fakeRequest({ failCommit = false } = {}) {
  const calls = [];
  const request = async (path, method, headers, body) => {
    calls.push({ path, method, headers, body });
    if (path === '/tablesdb/transactions' && method === 'POST') return { $id: 'tx-1' };
    if (path.includes('/tablesdb/transactions/tx-1') && method === 'PATCH' && body?.commit && failCommit) {
      const error = new Error('conflict'); error.statusCode = 409; throw error;
    }
    if (path.includes('/tablesdb/transactions/tx-1') && method === 'PATCH') return { status: 'committed' };
    if (path.includes('/tables/ledger/rows?')) return { rows: [{ $id: 'ledger-row', userId: 'u-1', balanceUnits: '100' }] };
    if (path.includes('/tables/treasury/rows?')) return { rows: [{ $id: 'treasury-row', controlKey: 'FUNDB_WITHDRAWAL_TREASURY' }] };
    return { rows: [] };
  };
  return { request, calls };
}

test('queryString binds all reads and writes to the same Appwrite transaction', () => {
  const value = queryString([{ method: 'equal', attribute: 'userId', values: ['u-1'] }], 'tx-1');
  assert.match(value, /transactionId=tx-1/);
  assert.match(decodeURIComponent(value), /queries\[\]=/);
});

test('store commits only after the callback has staged all reservation writes', async () => {
  const fake = fakeRequest();
  const store = createAppwriteWithdrawalStore({
    request: fake.request,
    headers: { 'X-Appwrite-Key': 'test-only' },
    databaseId: 'fundB_database',
    ledgerTableId: 'ledger',
    treasuryTableId: 'treasury',
    requestsTableId: 'requests',
    auditTableId: 'audit'
  });
  await store.runSerializable(async tx => {
    await tx.getLedgerByUserId('u-1');
    await tx.getTreasuryControl('FUNDB_WITHDRAWAL_TREASURY');
    await tx.updateLedger('u-1', { reservedWithdrawalUnits: '21' });
    await tx.updateTreasury('FUNDB_WITHDRAWAL_TREASURY', { reservedUnits: '21' });
    await tx.createWithdrawalRequest('request-1', { idempotencyKey: 'key-1' });
    await tx.createWithdrawalAudit('audit-1', { eventType: 'WITHDRAWAL_REQUESTED' });
  });
  const commitIndex = fake.calls.findIndex(x => x.path === '/tablesdb/transactions/tx-1' && x.body?.commit);
  assert.ok(commitIndex > 0);
  assert.equal(fake.calls[commitIndex].method, 'PATCH');
  assert.ok(fake.calls.slice(0, commitIndex).some(x => x.path.includes('/tables/ledger/rows/ledger-row')));
  assert.ok(fake.calls.slice(0, commitIndex).some(x => x.path.includes('/tables/treasury/rows/treasury-row')));
});

test('store rolls back when validation or staging throws', async () => {
  const fake = fakeRequest();
  const store = createAppwriteWithdrawalStore({ request: fake.request, headers: {}, databaseId: 'fundB_database' });
  await assert.rejects(store.runSerializable(async () => { throw new Error('blocked'); }), /blocked/);
  assert.ok(fake.calls.some(x => x.body?.rollback === true));
  assert.ok(!fake.calls.some(x => x.body?.commit === true));
});

test('store surfaces commit conflicts without retrying the transaction', async () => {
  const fake = fakeRequest({ failCommit: true });
  const store = createAppwriteWithdrawalStore({ request: fake.request, headers: {}, databaseId: 'fundB_database' });
  await assert.rejects(store.runSerializable(async () => 'staged'), { code: 'WITHDRAWAL_TRANSACTION_CONFLICT' });
  assert.equal(fake.calls.filter(x => x.body?.commit === true).length, 1);
});

test('store marks a lost commit response as unknown instead of retrying', async () => {
  const fake = fakeRequest();
  const original = fake.request;
  fake.request = async (...args) => {
    if (args[0] === '/tablesdb/transactions/tx-1' && args[3]?.commit) {
      const error = new Error('network timeout'); throw error;
    }
    return original(...args);
  };
  const store = createAppwriteWithdrawalStore({ request: fake.request, headers: {}, databaseId: 'fundB_database' });
  await assert.rejects(store.runSerializable(async () => 'staged'), { code: 'WITHDRAWAL_COMMIT_UNKNOWN' });
  assert.equal(fake.calls.filter(x => x.body?.commit === true).length, 0);
});
