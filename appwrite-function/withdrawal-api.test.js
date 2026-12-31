const test = require('node:test');
const assert = require('node:assert/strict');
const { handleWithdrawalAction } = require('./withdrawal-api');

const USER = 'staging:verified-user-1';
const DEST = '0xeccfc01cbf7dcbfad98f87485361f70c8080e833';
const NOW = new Date('2026-12-15T09:00:00.000Z');
const databaseId = 'fundB_database';
const tableIds = { ledger: 'fundBusers_ledger', withdrawals: 'withdrawal_requests', audit: 'mining_audit_log' };
const headers = { 'X-Appwrite-Project': 'test-project', 'X-Appwrite-Key': 'test-key' };
const ledgerColumns = ['userId','testnetBalance','consecutiveDays','lastWeeklyWithdrawalAt','balanceUnits','reservedWithdrawalUnits','activeWithdrawalRequestId','balanceMigrationStatus'];
const withdrawalColumns = ['userId','destinationAddress','amount','status','bscTestnetTxHash','createdAt',
  'amountUnits','idempotencyKey','statusCode','updatedAt','failureCode','confirmedAt','chainId','tokenContract'];

function fakeStore({ schemaReady = true, balance = 60, days = 7 } = {}) {
  const state = {
    ledger: { $id: 'ledger-row-1', userId: USER, testnetBalance: balance, consecutiveDays: days, lastWeeklyWithdrawalAt: null, balanceUnits: (BigInt(Math.round(balance * 100)) * 10n ** 16n).toString(), reservedWithdrawalUnits: '0', activeWithdrawalRequestId: '', balanceMigrationStatus: 'VERIFIED' },
    withdrawals: new Map(), audit: new Map(), operations: [], committed: false,
    treasury: { $id:'FUNDB_WITHDRAWAL_TREASURY', controlKey:'FUNDB_WITHDRAWAL_TREASURY', featureEnabled:true, allocationUnits:(1000n*10n**18n).toString(), paidUnits:'0', reservedUnits:'0', dailyCapUnits:(105n*10n**18n).toString(), dailyPaidUnits:'0', dailyReservedUnits:'0', weeklyCapUnits:(500n*10n**18n).toString(), weeklyPaidUnits:'0', weeklyReservedUnits:'0', dailyWindowStart:'2026-12-15T00:00:00.000Z', weeklyWindowStart:'2026-12-15T00:00:00.000Z' }
  };
  const request = async (path, method, _headers, body) => {
    if (path.endsWith('/tables/fundBusers_ledger/columns?limit=100')) {
      return { columns: ledgerColumns.map(key => ({ key })) };
    }
    if (path.endsWith('/tables/withdrawal_requests/columns?limit=100')) {
      const columns = (schemaReady ? withdrawalColumns : withdrawalColumns.filter(key => key !== 'amountUnits'));
      return { columns: columns.map(key => ({ key, ...(key === 'statusCode' ? { size: 32 } : {}) })) };
    }
    if (path.includes('/tables/fundBusers_ledger/rows?')) return { rows: [state.ledger], total: 1 };
    if (path.includes('/tables/fundb_withdrawal_treasury/rows/FUNDB_WITHDRAWAL_TREASURY') && method === 'GET') return state.treasury;
    if (path.includes('/tables/withdrawal_requests/rows?')) { const all=[...state.withdrawals.values()]; const rows=path.includes('statusCode') ? all.filter(r => r.statusCode === 'QUEUED') : all.filter(r => r.userId === USER); return { rows, total: rows.length }; }
    if (path.startsWith('/tablesdb/fundB_database/tables/withdrawal_requests/rows/')) {
      const id = decodeURIComponent(path.split('/').pop());
      const row = state.withdrawals.get(id);
      if (!row) throw Object.assign(new Error('Not found'), { statusCode: 404, type: 'row_not_found' });
      return row;
    }
    if (path === '/tablesdb/transactions' && method === 'POST') return { $id: 'transaction-1' };
    if (path.endsWith('/transactions/transaction-1/operations') && method === 'POST') {
      state.operations = body.operations;
      return { $id: 'transaction-1' };
    }
    if (path.endsWith('/transactions/transaction-1') && method === 'PATCH' && body.commit) {
      for (const op of state.operations) {
        if (op.action === 'update' && op.tableId === tableIds.ledger) Object.assign(state.ledger, op.data);
        if (op.action === 'create' && op.tableId === tableIds.withdrawals) state.withdrawals.set(op.rowId, { $id: op.rowId, ...op.data });
        if (op.action === 'create' && op.tableId === tableIds.audit) state.audit.set(op.rowId, { $id: op.rowId, ...op.data });
        if (op.action === 'update' && op.tableId === 'fundb_withdrawal_treasury') Object.assign(state.treasury, op.data);
      }
      state.committed = true;
      return { status: 'committed' };
    }
    if (path.endsWith('/transactions/transaction-1') && method === 'PATCH' && body.rollback) return { status: 'rolled_back' };
    throw new Error('Unexpected fake request: ' + method + ' ' + path);
  };
  return { request, state };
}

const base = (store, body) => handleWithdrawalAction({
  action: 'withdrawalRequest', userId: USER, body, request: store.request,
  databaseId, headers, tableIds, now: NOW, withdrawalRequestsEnabled: true
});

test('withdrawal requests are disabled by default before any schema read or balance reservation', async () => {
  const store = fakeStore();
  await assert.rejects(
    () => handleWithdrawalAction({
      action: 'withdrawalRequest', userId: USER,
      body: { amount: '21', destinationAddress: DEST, idempotencyKey: 'request-key-disabled' },
      request: store.request, databaseId, headers, tableIds, now: NOW
    }),
    { code: 'WITHDRAWALS_DISABLED', statusCode: 503 }
  );
  assert.equal(store.state.committed, false);
  assert.equal(store.state.ledger.testnetBalance, 60);
  assert.equal(store.state.withdrawals.size, 0);
  assert.equal(store.state.audit.size, 0);
});

test('withdrawal request atomically reserves balance, creates request and writes audit', async () => {
  const store = fakeStore();
  const result = await base(store, { amount: '21', destinationAddress: DEST, idempotencyKey: 'request-key-000001' });
  assert.equal(result.ok, true);
  assert.equal(result.created, true);
  assert.equal(result.status, 'PENDING');
  assert.equal(result.amount, '21');
  assert.equal(result.amountRaw, (21n * 10n ** 18n).toString());
  assert.equal(result.tokenContract, '0x6903A593920F9aA15D0673048A4D4eb40c5eE827');
  assert.equal(result.chainId, 97);
  assert.equal(store.state.ledger.testnetBalance, 39);
  assert.equal(store.state.ledger.balanceUnits, (60n * 10n ** 18n).toString());
  assert.equal(store.state.ledger.reservedWithdrawalUnits, (21n * 10n ** 18n).toString());
  assert.equal(store.state.ledger.activeWithdrawalRequestId, result.requestId);
  assert.equal(store.state.withdrawals.size, 1);
  assert.equal(store.state.audit.size, 1);
  const saved = [...store.state.withdrawals.values()][0];
  assert.equal(saved.amountUnits, (21n * 10n ** 18n).toString());
  assert.equal(saved.idempotencyKey.length, 64);
  assert.equal(saved.statusCode, 'PENDING');
  assert.equal(saved.status, 'PENDING');
  assert.equal(saved.bscTestnetTxHash, '');
  assert.equal(saved.tokenContract, '0x6903A593920F9aA15D0673048A4D4eb40c5eE827');
  assert.equal(result.sponsorPayout, 'NOT_YET_SUBMITTED');
});

test('queues an eligible request when global treasury capacity is exhausted without over-reserving treasury', async () => {
  const store = fakeStore();
  store.state.treasury.reservedUnits = (105n * 10n ** 18n).toString();
  store.state.treasury.dailyReservedUnits = (105n * 10n ** 18n).toString();
  store.state.treasury.weeklyReservedUnits = (105n * 10n ** 18n).toString();
  const result = await base(store, { amount: '21', destinationAddress: DEST, idempotencyKey: 'request-key-queue-0001' });
  assert.equal(result.status, 'QUEUED');
  assert.equal(store.state.ledger.reservedWithdrawalUnits, (21n * 10n ** 18n).toString());
  assert.equal(store.state.treasury.reservedUnits, (105n * 10n ** 18n).toString());
  const saved = [...store.state.withdrawals.values()][0];
  assert.equal(saved.statusCode, 'QUEUED');
  assert.equal(saved.status, 'PENDING');
});
test('same idempotency key returns the original request without a second debit', async () => {
  const store = fakeStore();
  const body = { amount: '21', destinationAddress: DEST, idempotencyKey: 'request-key-000002' };
  const first = await base(store, body);
  const second = await base(store, body);
  assert.equal(second.idempotent, true);
  assert.equal(second.requestId, first.requestId);
  assert.equal(store.state.ledger.testnetBalance, 39);
  assert.equal(store.state.withdrawals.size, 1);
});

test('unverified exact balance migrates only inside the same atomic reservation when there is no withdrawal history', async () => {
  const store = fakeStore();
  store.state.ledger.balanceMigrationStatus = 'UNVERIFIED';
  const result = await base(store, { amount: '21', destinationAddress: DEST, idempotencyKey: 'request-key-migrate-0001' });
  assert.equal(result.ok, true);
  assert.equal(store.state.committed, true);
  assert.equal(store.state.ledger.balanceMigrationStatus, 'VERIFIED');
  assert.equal(store.state.ledger.balanceUnits, (60n * 10n ** 18n).toString());
  assert.equal(store.state.ledger.reservedWithdrawalUnits, (21n * 10n ** 18n).toString());
  assert.equal(store.state.ledger.testnetBalance, 39);
});

test('unverified exact balance with any previous withdrawal history requires manual review', async () => {
  const store = fakeStore();
  store.state.ledger.balanceMigrationStatus = 'UNVERIFIED';
  store.state.withdrawals.set('previous-failed', {
    $id: 'previous-failed', userId: USER, status: 'FAILED', statusCode: 'FAILED',
    amountUnits: (3n * 10n ** 18n).toString()
  });
  await assert.rejects(() => base(store, { amount: '21', destinationAddress: DEST, idempotencyKey: 'request-key-migrate-history' }),
    { code: 'EXACT_BALANCE_HISTORY_REVIEW_REQUIRED' });
  assert.equal(store.state.committed, false);
  assert.equal(store.state.ledger.testnetBalance, 60);
  assert.equal(store.state.ledger.balanceMigrationStatus, 'UNVERIFIED');
});

test('exact balance mismatch fails closed before any reservation', async () => {
  const store = fakeStore();
  store.state.ledger.balanceUnits = (61n * 10n ** 18n).toString();
  await assert.rejects(() => base(store, { amount: '21', destinationAddress: DEST, idempotencyKey: 'request-key-mismatch' }),
    { code: 'EXACT_BALANCE_LEGACY_MISMATCH' });
  assert.equal(store.state.committed, false);
});

test('schema mismatch fails closed before any transaction or ledger write', async () => {
  const store = fakeStore({ schemaReady: false });
  await assert.rejects(
    () => base(store, { amount: '21', destinationAddress: DEST, idempotencyKey: 'request-key-000003' }),
    { code: 'WITHDRAWAL_SCHEMA_NOT_READY' }
  );
  assert.equal(store.state.committed, false);
  assert.equal(store.state.ledger.testnetBalance, 60);
});

test('rejects insufficient balance, short streak and duplicate pending requests', async () => {
  const low = fakeStore({ balance: 20 });
  await assert.rejects(
    () => base(low, { amount: '21', destinationAddress: DEST, idempotencyKey: 'request-key-000004' }),
    { code: 'INSUFFICIENT_AVAILABLE_BALANCE' }
  );
  const short = fakeStore({ days: 6 });
  await assert.rejects(
    () => base(short, { amount: '21', destinationAddress: DEST, idempotencyKey: 'request-key-000005' }),
    { code: 'SEVEN_DAY_MINING_STREAK_REQUIRED' }
  );
  const pending = fakeStore();
  pending.state.withdrawals.set('existing-pending', {
    $id: 'existing-pending', userId: USER, status: 'PENDING_SPONSOR_FUNDS', statusCode: 'PENDING_SPONSOR_FUNDS'
  });
  await assert.rejects(
    () => base(pending, { amount: '21', destinationAddress: DEST, idempotencyKey: 'request-key-000006' }),
    { code: 'WITHDRAWAL_ALREADY_PENDING' }
  );
});

test('status lookup is restricted to the authenticated account', async () => {
  const store = fakeStore();
  store.state.withdrawals.set('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', {
    $id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', userId: 'another-user',
    status: 'PENDING', amountRaw: '21', destinationAddress: DEST
  });
  await assert.rejects(() => handleWithdrawalAction({
    action: 'withdrawalStatus', userId: USER, body: { requestId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    request: store.request, databaseId, headers, tableIds, now: NOW
  }), { code: 'WITHDRAWAL_NOT_FOUND' });
});


const preview = store => handleWithdrawalAction({
  action: 'withdrawalPreview', userId: USER, body: {}, request: store.request,
  databaseId, headers, tableIds, now: NOW
});

test('read-only withdrawal preview reports separate ledger and withdrawal states', async () => {
  const store = fakeStore({ balance: 60, days: 7 });
  store.state.ledger.balanceUnits = (63n * 10n ** 18n).toString();
  store.state.ledger.reservedWithdrawalUnits = (3n * 10n ** 18n).toString();
  store.state.ledger.activeWithdrawalRequestId = 'pending-1';
  store.state.withdrawals.set('pending-1', {
    $id: 'pending-1', userId: USER, status: 'PENDING', statusCode: 'PENDING',
    amountUnits: (3n * 10n ** 18n).toString(), createdAt: NOW.toISOString()
  });
  store.state.withdrawals.set('confirmed-1', {
    $id: 'confirmed-1', userId: USER, status: 'CONFIRMED', statusCode: 'CONFIRMED',
    amountUnits: (21n * 10n ** 18n).toString()
  });
  store.state.withdrawals.set('failed-1', {
    $id: 'failed-1', userId: USER, status: 'FAILED', statusCode: 'FAILED',
    amountUnits: (5n * 10n ** 18n).toString()
  });
  const beforeBalance = store.state.ledger.testnetBalance;
  const result = await preview(store);
  assert.equal(result.readOnly, true);
  assert.equal(result.withdrawalEnabled, false);
  assert.equal(result.policyEligible, false);
  assert.ok(result.policyReasons.includes('WITHDRAWAL_ALREADY_PENDING'));
  assert.equal(result.confirmedLedgerBalance, '63');
  assert.equal(result.availableWithdrawalBalance, '60');
  assert.equal(result.pendingWithdrawalAmount, '3');
  assert.equal(result.confirmedOnChainDistributedAmount, '21');
  assert.equal(result.failedOrCancelledWithdrawalAmount, '5');
  assert.equal(result.consecutiveQualifyingDays, 7);
  assert.equal(result.requiredQualifyingDays, 7);
  assert.equal(result.minimumWithdrawal, '21');
  assert.equal(result.maximumWithdrawal, '105');
  assert.equal(result.cooldownHours, 168);
  assert.equal(store.state.ledger.testnetBalance, beforeBalance);
  assert.equal(store.state.operations.length, 0);
  assert.equal(store.state.committed, false);
});

test('read-only preview returns policy blockers without changing the ledger', async () => {
  const store = fakeStore({ balance: 20, days: 6 });
  const result = await preview(store);
  assert.equal(result.readOnly, true);
  assert.equal(result.policyEligible, false);
  assert.deepEqual(result.policyReasons, [
    'SEVEN_DAY_MINING_STREAK_REQUIRED',
    'WITHDRAWAL_BELOW_MINIMUM'
  ]);
  assert.equal(store.state.ledger.testnetBalance, 20);
  assert.equal(store.state.operations.length, 0);
});

test('read-only preview fails closed when historical withdrawal amount is malformed', async () => {
  const store = fakeStore();
  store.state.withdrawals.set('bad-history', {
    $id: 'bad-history', userId: USER, status: 'CONFIRMED', statusCode: 'CONFIRMED', amountUnits: 'not-an-integer'
  });
  await assert.rejects(() => preview(store), { code: 'WITHDRAWAL_HISTORY_INVALID' });
  assert.equal(store.state.ledger.testnetBalance, 60);
  assert.equal(store.state.operations.length, 0);
});
