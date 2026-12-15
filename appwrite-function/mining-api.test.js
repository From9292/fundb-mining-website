'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleMiningAction } = require('./mining-api');

function mockStore({ sessions = [], ledgers = [], audit = [] } = {}) {
  const calls = [];
  const request = async (path, method, headers, body) => {
    calls.push({ path, method, body });
    if (path.includes('/transactions') && method === 'POST' && !path.includes('/operations')) return { $id: 'tx-1' };
    if (path.endsWith('/operations')) return { $id: 'tx-1' };
    if (path.endsWith('/tx-1') && method === 'PATCH') return { status: 'committed' };
    if (path.includes('/tables/') && path.includes('/rows?') &&
        decodeURIComponent(path.split('?')[1] || '').includes('"method":"limit"')) {
      const tableId = path.split('/tables/')[1]?.split('/')[0];
      return { rows: tableId === 'mining_sessions' ? sessions :
        (tableId === 'mining_audit_log' ? audit : ledgers) };
    }
    return { rows: [] };
  };
  return { request, calls };
}
test('mining start creates a 24-hour session and atomically stages ledger, session and audit', async () => {
  const store = mockStore();
  const result = await handleMiningAction({ action:'miningStart', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} });
  assert.equal(result.ok, true);
  assert.equal(Date.parse(result.session.endTime)-Date.parse(result.session.startTime), 86400000);
  const ops = store.calls.find(c=>c.path.endsWith('/operations')).body.operations;
  assert.equal(ops.length, 3);
  assert.deepEqual(ops.map(x=>x.action), ['create','create','create']);
  assert.ok(ops.some(operation => operation.tableId === 'mining_audit_log'),
    'audit writes must target the internal Appwrite table ID');
  const reads = store.calls.filter(call => call.method === 'GET' && call.path.includes('/rows?'));
  assert.ok(reads.every(call => {
    const decoded = decodeURIComponent(call.path.split('?')[1] || '');
    return decoded.includes('"method":"equal"') && decoded.includes('"attribute":"user_id"') ||
      decoded.includes('"method":"equal"') && decoded.includes('"attribute":"userId"');
  }), 'every mining table read must be scoped to the authenticated storage identity');
  assert.ok(reads.every(call => !decodeURIComponent(call.path.split('?')[1] || '').includes('"method":"cursorAfter"')),
    'mining reads must not paginate through the shared table');
});
test('status never invents an active session', async () => {
  const store = mockStore();
  const result = await handleMiningAction({ action:'miningStatus', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} });
  assert.equal(result.session, null);
  assert.equal(result.balance, 0);
});

test('repeated miningStart returns the same verified session instead of failing or creating another row', async () => {
  const crypto = require('node:crypto');
  const DAY = 24 * 60 * 60 * 1000;
  const start = new Date(Date.now() - 60_000);
  const end = new Date(start.getTime() + DAY);
  const sessionId = crypto.createHash('sha256')
    .update('fundb-session-start:user-1:' + Math.floor(start.getTime() / DAY))
    .digest('hex').slice(0, 32);
  const store = mockStore({
    sessions: [{ $id:sessionId, user_id:'user-1', start_time:start.toISOString(),
      end_time:end.toISOString(), status:'active', reward_points:0 }],
    ledgers: [{ $id:'ledger-1', userId:'user-1', testnetBalance:4.5,
      consecutiveDays:2, sessionStartTime:start.toISOString(), sessionEndTime:end.toISOString() }]
  });
  const result = await handleMiningAction({ action:'miningStart', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} });
  assert.equal(result.ok, true);
  assert.equal(result.started, false);
  assert.equal(result.idempotent, true);
  assert.equal(result.session.id, sessionId);
  assert.equal(result.balance, 4.5);
  assert.equal(store.calls.some(call => call.path.endsWith('/operations')), false,
    'an idempotent retry must not stage another session, ledger update or reward');
});

test('duplicate active rows resolve only to the session identified by the ledger', async () => {
  const start = new Date(Date.now() - 60_000).toISOString();
  const end = new Date(Date.now() + 86_340_000).toISOString();
  const store = mockStore({
    sessions: [
      { $id:'orphan-session', user_id:'user-1', start_time:'2026-01-01T00:00:00.000Z', end_time:'2026-01-02T00:00:00.000Z', status:'active' },
      { $id:'ledger-session', user_id:'user-1', start_time:start, end_time:end, status:'active' }
    ],
    ledgers: [{ $id:'ledger-1', userId:'user-1', testnetBalance:0, consecutiveDays:0, sessionStartTime:start, sessionEndTime:end }]
  });
  const result = await handleMiningAction({ action:'miningStatus', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} });
  assert.equal(result.session.id, 'ledger-session');
});

test('two genuinely live active sessions remain blocked when the ledger cannot identify one', async () => {
  const startA = new Date(Date.now() - 60000);
  const startB = new Date(Date.now() - 30000);
  const store = mockStore({ sessions: [
    { $id:'session-a', user_id:'user-1', start_time:startA.toISOString(), end_time:new Date(startA.getTime()+86400000).toISOString(), status:'active' },
    { $id:'session-b', user_id:'user-1', start_time:startB.toISOString(), end_time:new Date(startB.getTime()+86400000).toISOString(), status:'active' }
  ], ledgers: [{ $id:'ledger-1', userId:'user-1', testnetBalance:0, consecutiveDays:0 }] });
  await assert.rejects(() => handleMiningAction({ action:'miningStatus', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} }),
    error => error.code === 'DUPLICATE_ACTIVE_SESSIONS');
  assert.equal(store.calls.some(call => call.path.endsWith('/operations')), false);
});
test('claim uses a deterministic per-session audit row as an idempotency barrier', async () => {
  const crypto = require('node:crypto');
  const start = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  const end = new Date(Date.parse(start) + 24 * 60 * 60 * 1000).toISOString();
  const store = mockStore({
    sessions: [{ $id:'session-claim-1', user_id:'user-1', start_time:start, end_time:end, status:'active' }],
    ledgers: [{ $id:'ledger-1', userId:'user-1', testnetBalance:0, consecutiveDays:0, sessionStartTime:start, sessionEndTime:end }]
  });
  const result = await handleMiningAction({ action:'miningClaim', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} });
  assert.equal(result.claimed, true);
  assert.equal(result.amount, 3);
  assert.equal(result.asset, 'tFUNDB');
  const operations = store.calls.find(call => call.path.endsWith('/operations')).body.operations;
  const audit = operations.find(operation => operation.tableId === 'mining_audit_log');
  const expectedId = crypto.createHash('sha256').update('fundb-session-claim:session-claim-1').digest('hex').slice(0, 32);
  assert.equal(audit.rowId, expectedId);
});


test('expired active legacy rows without a matching ledger are ignored and never mutated', async () => {
  const target = 'staging:legacy-user';
  const store = mockStore({ sessions: [
    { $id:'legacy-a', user_id:target, start_time:'2026-12-11T03:41:54.042Z', end_time:'2026-12-12T03:41:54.042Z', status:'active', reward_points:0 },
    { $id:'legacy-b', user_id:target, start_time:'2026-12-12T06:00:18.664Z', end_time:'2026-12-13T06:00:18.664Z', status:'active', reward_points:0 }
  ] });
  const result = await handleMiningAction({ action:'miningStatus', userId:target, request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} });
  assert.equal(result.session, null);
  assert.equal(result.balance, 0);
  assert.equal(store.calls.some(call => call.path.endsWith('/operations')), false);
});

test('new mining can start with expired active legacy rows and leaves them unchanged', async () => {
  const target = 'staging:legacy-user';
  const store = mockStore({ sessions: [
    { $id:'legacy-a', user_id:target, start_time:'2026-12-11T03:41:54.042Z', end_time:'2026-12-12T03:41:54.042Z', status:'active', reward_points:0 },
    { $id:'legacy-b', user_id:target, start_time:'2026-12-12T06:00:18.664Z', end_time:'2026-12-13T06:00:18.664Z', status:'active', reward_points:0 }
  ] });
  const result = await handleMiningAction({ action:'miningStart', userId:target, request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} });
  assert.equal(result.started, true);
  const ops = store.calls.find(call => call.path.endsWith('/operations')).body.operations;
  assert.ok(ops.some(op => op.tableId === 'mining_sessions' && op.action === 'create'));
  assert.equal(ops.some(op => op.action === 'update' && ['legacy-a','legacy-b'].includes(op.rowId)), false);
});


test('verified exact-unit ledger receives exactly 3 FUNDB in 18-decimal base units on claim', async () => {
  const start = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  const end = new Date(Date.parse(start) + 24 * 60 * 60 * 1000).toISOString();
  const store = mockStore({
    sessions: [{ $id:'session-exact-claim', user_id:'user-1', start_time:start, end_time:end, status:'active' }],
    ledgers: [{ $id:'ledger-exact', userId:'user-1', testnetBalance:0, balanceUnits:'5000000000000000000',
      balanceMigrationStatus:'VERIFIED', reservedWithdrawalUnits:'0', consecutiveDays:0,
      sessionStartTime:start, sessionEndTime:end }]
  });
  const result = await handleMiningAction({ action:'miningClaim', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} });
  assert.equal(result.claimed, true);
  const operations = store.calls.find(call => call.path.endsWith('/operations')).body.operations;
  const ledgerUpdate = operations.find(op => op.tableId === 'fundBusers_ledger' && op.action === 'update');
  assert.equal(ledgerUpdate.data.balanceUnits, '8000000000000000000');
  const audit = operations.find(op => op.tableId === 'mining_audit_log');
  assert.equal(audit.data.amountUnits, '3000000000000000000');
});

test('unverified legacy ledger keeps claim compatibility but does not fabricate exact units', async () => {
  const start = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  const end = new Date(Date.parse(start) + 24 * 60 * 60 * 1000).toISOString();
  const store = mockStore({
    sessions: [{ $id:'session-unverified-claim', user_id:'user-1', start_time:start, end_time:end, status:'active' }],
    ledgers: [{ $id:'ledger-unverified', userId:'user-1', testnetBalance:2.25,
      balanceMigrationStatus:'UNVERIFIED', consecutiveDays:0,
      sessionStartTime:start, sessionEndTime:end }]
  });
  const result = await handleMiningAction({ action:'miningClaim', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} });
  assert.equal(result.claimed, true);
  const operations = store.calls.find(call => call.path.endsWith('/operations')).body.operations;
  const ledgerUpdate = operations.find(op => op.tableId === 'fundBusers_ledger' && op.action === 'update');
  assert.equal(ledgerUpdate.data.testnetBalance, 5.25);
  assert.equal(Object.hasOwn(ledgerUpdate.data, 'balanceUnits'), false);
  const audit = operations.find(op => op.tableId === 'mining_audit_log');
  assert.equal(Object.hasOwn(audit.data, 'amountUnits'), false);
});
