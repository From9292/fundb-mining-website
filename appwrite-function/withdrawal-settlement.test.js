const test = require('node:test');
const assert = require('node:assert/strict');
const { settleWithdrawal } = require('./withdrawal-settlement');

const USER = 'staging:verified-user-1';
const ID = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const HASH = '0x' + '1'.repeat(64);
const CONTRACT = '0x6903A593920F9aA15D0673048A4D4eb40c5eE827';
const DEST = '0xeccfc01cbf7dcbfad98f87485361f70c8080e833';
const NOW = new Date('2026-12-15T09:00:00.000Z');
const databaseId = 'fundB_database';
const tableIds = { ledger: 'fundBusers_ledger', withdrawals: 'withdrawal_requests', audit: 'mining_audit_log' };
const headers = { 'X-Appwrite-Project': 'test-project', 'X-Appwrite-Key': 'test-key' };

function fakeStore(status = 'PENDING') {
  const state = {
    ledger: { $id: 'ledger-row-1', userId: USER, testnetBalance: 39, consecutiveDays: 7, lastWeeklyWithdrawalAt: null, balanceUnits: (60n * 10n ** 18n).toString(), reservedWithdrawalUnits: (21n * 10n ** 18n).toString(), activeWithdrawalRequestId: ID, balanceMigrationStatus: 'VERIFIED' },
    withdrawal: { $id: ID, userId: USER, destinationAddress: DEST, amount: 21,
      amountUnits: (21n * 10n ** 18n).toString(), status, statusCode: status, bscTestnetTxHash: '' },
    audit: new Map(), operations: new Map(), committed: false, nextTx: 0,
    treasury: { $id:'FUNDB_WITHDRAWAL_TREASURY', controlKey:'FUNDB_WITHDRAWAL_TREASURY', featureEnabled:true, allocationUnits:(1000n*10n**18n).toString(), paidUnits:'0', reservedUnits:(21n*10n**18n).toString(), dailyCapUnits:(105n*10n**18n).toString(), dailyPaidUnits:'0', dailyReservedUnits:(21n*10n**18n).toString(), weeklyCapUnits:(500n*10n**18n).toString(), weeklyPaidUnits:'0', weeklyReservedUnits:(21n*10n**18n).toString(), dailyWindowStart:'2026-12-15T00:00:00.000Z', weeklyWindowStart:'2026-12-15T00:00:00.000Z' }
  };
  const request = async (path, method, _headers, body) => {
    if (path.endsWith('/tables/withdrawal_requests/rows/' + ID) && method === 'GET') return state.withdrawal;
    if (path.includes('/tables/fundBusers_ledger/rows?')) return { rows: [state.ledger], total: 1 };
    if (path.includes('/tables/fundb_withdrawal_treasury/rows/FUNDB_WITHDRAWAL_TREASURY') && method === 'GET') return state.treasury;
    if (path.includes('/tables/withdrawal_requests/rows?')) return { rows: [], total: 0 };
    if (path === '/tablesdb/transactions' && method === 'POST') {
      const id = 'settlement-tx-' + (++state.nextTx);
      state.operations.set(id, []);
      return { $id: id };
    }
    const operationsMatch = path.match(/\/transactions\/(settlement-tx-\d+)\/operations$/);
    if (operationsMatch && method === 'POST') {
      state.operations.set(operationsMatch[1], body.operations);
      return { $id: operationsMatch[1] };
    }
    const transactionMatch = path.match(/\/transactions\/(settlement-tx-\d+)$/);
    if (transactionMatch && method === 'PATCH' && body.commit) {
      const operations = state.operations.get(transactionMatch[1]) || [];
      const auditCreate = operations.find(op => op.action === 'create' && op.tableId === tableIds.audit);
      if (auditCreate && state.audit.has(auditCreate.rowId)) {
        throw Object.assign(new Error('Duplicate audit row'), { statusCode: 409, type: 'row_already_exists' });
      }
      for (const op of operations) {
        if (op.action === 'update' && op.tableId === tableIds.withdrawals) Object.assign(state.withdrawal, op.data);
        if (op.action === 'update' && op.tableId === tableIds.ledger) Object.assign(state.ledger, op.data);
        if (op.action === 'update' && op.tableId === 'fundb_withdrawal_treasury') Object.assign(state.treasury, op.data);
        if (op.action === 'create' && op.tableId === tableIds.audit) state.audit.set(op.rowId, op.data);
      }
      state.committed = true;
      return { status: 'committed' };
    }
    if (transactionMatch && method === 'PATCH' && body.rollback) return { status: 'rolled_back' };
    throw new Error('Unexpected fake request: ' + method + ' ' + path);
  };
  return { state, request };
}

const call = (store, args) => settleWithdrawal({
  requestId: ID, request: store.request, databaseId, headers, tableIds, now: NOW, ...args
});

test('failed pre-submission request refunds exactly once and writes audit atomically', async () => {
  const store = fakeStore('PENDING_SPONSOR_FUNDS');
  const result = await call(store, { outcome: 'FAILED' });
  assert.equal(result.status, 'FAILED');
  assert.equal(store.state.ledger.testnetBalance, 60);
  assert.equal(store.state.treasury.reservedUnits, '0');
  assert.equal(store.state.treasury.paidUnits, '0');
  assert.equal(store.state.withdrawal.status, 'FAILED');
  assert.equal(store.state.audit.size, 1);
  const retry = await call(store, { outcome: 'FAILED' });
  assert.equal(retry.idempotent, true);
  assert.equal(store.state.ledger.testnetBalance, 60);
  assert.equal(store.state.audit.size, 1);
});

test('cancelling a queued request releases the user ledger reservation without decrementing treasury', async () => {
  const store = fakeStore('QUEUED');
  store.state.treasury.reservedUnits = '0';
  store.state.treasury.dailyReservedUnits = '0';
  store.state.treasury.weeklyReservedUnits = '0';
  const result = await call(store, { outcome: 'CANCELLED' });
  assert.equal(result.status, 'CANCELLED');
  assert.equal(store.state.ledger.testnetBalance, 60);
  assert.equal(store.state.treasury.reservedUnits, '0');
  assert.equal(store.state.treasury.paidUnits, '0');
});
test('cancelled pre-submission request refunds the internal reservation', async () => {
  const store = fakeStore('PENDING');
  const result = await call(store, { outcome: 'CANCELLED' });
  assert.equal(result.status, 'CANCELLED');
  assert.equal(store.state.ledger.testnetBalance, 60);
});

test('confirmed settlement requires exact selected contract, chain, recipient, amount and tx hash proof', async () => {
  const store = fakeStore('PROCESSING');
  const proof = {
    verified: true, chainId: 97, tokenContract: CONTRACT, destinationAddress: DEST,
    amountRaw: (21n * 10n ** 18n).toString(), transactionHash: HASH
  };
  const result = await call(store, { outcome: 'CONFIRMED', txHash: HASH, proof });
  assert.equal(result.status, 'CONFIRMED');
  assert.equal(store.state.ledger.testnetBalance, 39);
  assert.equal(store.state.ledger.consecutiveDays, 0);
  assert.equal(store.state.ledger.lastWeeklyWithdrawalAt, NOW.toISOString());
  assert.equal(store.state.treasury.reservedUnits, '0');
  assert.equal(store.state.treasury.paidUnits, (21n * 10n ** 18n).toString());
  assert.equal(store.state.treasury.dailyPaidUnits, (21n * 10n ** 18n).toString());
  assert.equal(store.state.treasury.weeklyPaidUnits, (21n * 10n ** 18n).toString());
  assert.equal(store.state.withdrawal.bscTestnetTxHash, HASH);
  assert.equal(store.state.withdrawal.confirmedAt, NOW.toISOString());
});

test('rejects unverified confirmation without touching the ledger', async () => {
  const store = fakeStore('PROCESSING');
  await assert.rejects(() => call(store, { outcome: 'CONFIRMED', txHash: HASH, proof: { verified: false } }),
    { code: 'UNVERIFIED_BLOCKCHAIN_CONFIRMATION' });
  assert.equal(store.state.ledger.testnetBalance, 39);
  assert.equal(store.state.committed, false);
});

test('releases a submitted reservation after authoritative terminal Turnkey failure with no transaction hash', async () => {
  const store = fakeStore('PROCESSING');
  const proof = { providerTerminalFailure: true, status: 'FAILED', requestId: ID,
    sendTransactionStatusId: 'status-id-12345678' };
  const result = await call(store, { outcome: 'FAILED', proof });
  assert.equal(result.status, 'FAILED');
  assert.equal(store.state.ledger.testnetBalance, 60);
  assert.equal(store.state.ledger.balanceUnits, (60n * 10n ** 18n).toString());
  assert.equal(store.state.ledger.reservedWithdrawalUnits, '0');
  assert.equal(store.state.withdrawal.failureCode, 'TURNKEY_TERMINAL_FAILURE');
});

test('rejects a provider failure proof without the exact request and status identity', async () => {
  const store = fakeStore('PROCESSING');
  await assert.rejects(() => call(store, { outcome: 'FAILED', proof: {
    providerTerminalFailure: true, status: 'FAILED', requestId: 'b'.repeat(32),
    sendTransactionStatusId: 'status-id-12345678'
  } }), { code: 'UNVERIFIED_WITHDRAWAL_FAILURE' });
  assert.equal(store.state.ledger.testnetBalance, 39);
  assert.equal(store.state.committed, false);
});

test('releases reservation only after an exact on-chain reverted transfer receipt', async () => {
  const store = fakeStore('PROCESSING');
  const proof = { verified: true, failed: true, receiptFailed: true, chainId: 97,
    tokenContract: CONTRACT, sender: '0xd4b30732782754f64e52def847586cffdfb7f115',
    destinationAddress: DEST, amountRaw: (21n * 10n ** 18n).toString(), transactionHash: HASH };
  const result = await call(store, { outcome: 'FAILED', txHash: HASH, proof });
  assert.equal(result.status, 'FAILED');
  assert.equal(store.state.ledger.testnetBalance, 60);
  assert.equal(store.state.withdrawal.bscTestnetTxHash, HASH);
});

test('does not refund a submitted transaction without a verified reverted receipt', async () => {
  const store = fakeStore('PROCESSING');
  await assert.rejects(() => call(store, { outcome: 'FAILED' }), { code: 'UNVERIFIED_WITHDRAWAL_FAILURE' });
  assert.equal(store.state.ledger.testnetBalance, 39);
  assert.equal(store.state.committed, false);
});

test('does not permit cancellation after a transaction enters processing', async () => {
  const store = fakeStore('PROCESSING');
  await assert.rejects(() => call(store, { outcome: 'CANCELLED' }), { code: 'CANNOT_CANCEL_SUBMITTED_WITHDRAWAL' });
  assert.equal(store.state.ledger.testnetBalance, 39);
});


test('rejects confirmation proof when any chain, contract, recipient, amount or transaction identity differs', async () => {
  const mutations = [
    proof => ({ ...proof, chainId: 56 }),
    proof => ({ ...proof, tokenContract: '0x1111111111111111111111111111111111111111' }),
    proof => ({ ...proof, destinationAddress: '0x1111111111111111111111111111111111111111' }),
    proof => ({ ...proof, amountRaw: (22n * 10n ** 18n).toString() }),
    proof => ({ ...proof, transactionHash: '0x' + '2'.repeat(64) })
  ];
  for (const mutate of mutations) {
    const store = fakeStore('PROCESSING');
    const proof = mutate({
      verified: true, chainId: 97, tokenContract: CONTRACT, destinationAddress: DEST,
      amountRaw: (21n * 10n ** 18n).toString(), transactionHash: HASH
    });
    await assert.rejects(
      () => call(store, { outcome: 'CONFIRMED', txHash: HASH, proof }),
      { code: 'UNVERIFIED_BLOCKCHAIN_CONFIRMATION' }
    );
    assert.equal(store.state.ledger.testnetBalance, 39);
    assert.equal(store.state.committed, false);
  }
});

test('terminal settlement is idempotent only for the same terminal outcome', async () => {
  const store = fakeStore('FAILED');
  const retry = await call(store, { outcome: 'FAILED' });
  assert.equal(retry.idempotent, true);
  assert.equal(store.state.ledger.testnetBalance, 39);
  await assert.rejects(
    () => call(store, { outcome: 'CANCELLED' }),
    { code: 'WITHDRAWAL_ALREADY_SETTLED' }
  );
  assert.equal(store.state.ledger.testnetBalance, 39);
  assert.equal(store.state.committed, false);
});


test('concurrent terminal settlement can refund and audit only once', async () => {
  const store = fakeStore('PENDING_SPONSOR_FUNDS');
  const results = await Promise.all([
    call(store, { outcome: 'FAILED' }),
    call(store, { outcome: 'FAILED' })
  ]);
  assert.equal(results.filter(result => result.idempotent === false).length, 1);
  assert.equal(results.filter(result => result.idempotent === true).length, 1);
  assert.equal(store.state.ledger.testnetBalance, 60);
  assert.equal(store.state.audit.size, 1);
  assert.equal(store.state.withdrawal.statusCode, 'FAILED');
});
