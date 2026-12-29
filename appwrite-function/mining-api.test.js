'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleMiningAction } = require('./mining-api');

function mockStore({ sessions = [], ledgers = [], audit = [], legacySessions = [], legacyLedgers = [] } = {}) {
  const calls = [];
  const request = async (path, method, headers, body) => {
    calls.push({ path, method, body });
    if (path.includes('/transactions') && method === 'POST' && !path.includes('/operations')) return { $id: 'tx-1' };
    if (path.endsWith('/operations')) return { $id: 'tx-1' };
    if (path.endsWith('/tx-1') && method === 'PATCH') return { status: 'committed' };
    if (path.includes('/tables/') && path.includes('/rows?') &&
        decodeURIComponent(path.split('?')[1] || '').includes('"method":"limit"')) {
      const tableId = path.split('/tables/')[1]?.split('/')[0];
      const decodedQuery = decodeURIComponent(path.split('?')[1] || '');
      const userIdMatch = decodedQuery.match(/"values":\["([^"]+)"\]/);
      const requestedUserId = userIdMatch ? userIdMatch[1] : '';
      const currentRows = tableId === 'mining_sessions' ? sessions : ledgers;
      const currentRowsContainUser = currentRows.some(row =>
        String(tableId === 'mining_sessions' ? row.user_id : row.userId) === requestedUserId);
      const isLegacyNamespace = requestedUserId.startsWith('staging:') && !currentRowsContainUser;
      return { rows: tableId === 'mining_sessions'
        ? (isLegacyNamespace ? legacySessions : sessions)
        : (tableId === 'mining_audit_log' ? audit : (isLegacyNamespace ? legacyLedgers : ledgers)) };
    }
    return { rows: [] };
  };
  return { request, calls };
}
test('canonical zero balance never hides a previous staging ledger or sessions', async () => {
  const store = mockStore({
    ledgers: [{ $id:'canonical-ledger', userId:'user-1', testnetBalance:0 }],
    legacyLedgers: [{ $id:'legacy-ledger', userId:'staging:user-1', testnetBalance:3 }],
    legacySessions: [{ $id:'legacy-session', user_id:'staging:user-1', status:'completed' }]
  });
  await assert.rejects(() => handleMiningAction({ action:'miningStatus', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} }),
    error => error.code === 'LEGACY_MINING_NAMESPACE_REVIEW' &&
      error.diagnostics.legacyBalance === 3 &&
      error.diagnostics.legacySessionCount === 1);
  assert.equal(store.calls.some(call => call.path.endsWith('/operations')), false,
    'legacy namespace detection must never migrate or mutate balances or sessions');
});

test('missing canonical ledger with previous staging sessions blocks new zero-balance ledger creation', async () => {
  const store = mockStore({
    legacySessions: [{ $id:'legacy-session', user_id:'staging:user-1', status:'completed' }]
  });
  await assert.rejects(() => handleMiningAction({ action:'miningStart', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} }),
    error => error.code === 'LEGACY_MINING_NAMESPACE_REVIEW');
  assert.equal(store.calls.some(call => call.path.endsWith('/operations')), false,
    'no new zero-balance ledger or mining session may be created while older records need review');
});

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

test('mining status preserves six-decimal ledger precision for wallet display', async () => {
  const store = mockStore({
    ledgers: [{ $id:'ledger-precision', userId:'user-1', testnetBalance:1.234567, consecutiveDays:3 }]
  });
  const result = await handleMiningAction({ action:'miningStatus', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} });
  assert.equal(result.balance, 1.234567);
  assert.equal(result.consecutiveDays, 3);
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
  const now = Date.now();
  const start = new Date(now - 60_000).toISOString();
  const end = new Date(now + 86_340_000).toISOString();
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
  const ledgerUpdate = operations.find(operation => operation.action === 'update' && operation.tableId === 'fundBusers_ledger');
  assert.equal(ledgerUpdate.data.balanceUnits, (3n * 10n ** 18n).toString());
  assert.equal(ledgerUpdate.data.balanceMigrationStatus, 'UNVERIFIED');
  const audit = operations.find(operation => operation.tableId === 'mining_audit_log');
  const expectedId = crypto.createHash('sha256').update('fundb-session-claim:session-claim-1').digest('hex').slice(0, 32);
  assert.equal(audit.rowId, expectedId);
});


test('claim refuses a stored session that ends before the full 24 hours', async () => {
  const start = new Date(Date.now() - 10 * 60 * 60 * 1000).toISOString();
  const end = new Date(Date.parse(start) + 15 * 60 * 60 * 1000).toISOString();
  const store = mockStore({
    sessions: [{ $id:'session-short-claim', user_id:'user-1', start_time:start, end_time:end, status:'active' }],
    ledgers: [{ $id:'ledger-1', userId:'user-1', testnetBalance:6,
      consecutiveDays:2, sessionStartTime:start, sessionEndTime:end }]
  });
  await assert.rejects(() => handleMiningAction({ action:'miningClaim', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} }),
    error => ['SESSION_DURATION_INVALID', 'NO_CLAIMABLE_SESSION'].includes(error.code));
  assert.equal(store.calls.some(call => call.path.endsWith('/operations')), false,
    'a shortened session must never credit rewards or mutate the ledger');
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

test('verified exact mining balance increases by the reward while preserving an outstanding reservation', async () => {
  const crypto = require('node:crypto');
  const start = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  const end = new Date(Date.parse(start) + 24 * 60 * 60 * 1000).toISOString();
  const store = mockStore({
    sessions: [{ $id:'session-exact-claim', user_id:'user-1', start_time:start, end_time:end, status:'active' }],
    ledgers: [{ $id:'ledger-exact', userId:'user-1', testnetBalance:39, balanceUnits:(60n*10n**18n).toString(),
      reservedWithdrawalUnits:(21n*10n**18n).toString(), activeWithdrawalRequestId:'a'.repeat(32),
      balanceMigrationStatus:'VERIFIED', consecutiveDays:6, sessionStartTime:start, sessionEndTime:end }]
  });
  const result = await handleMiningAction({ action:'miningClaim', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} });
  assert.equal(result.balance, 42);
  const operations = store.calls.find(call => call.path.endsWith('/operations')).body.operations;
  const ledgerUpdate = operations.find(operation => operation.action === 'update' && operation.tableId === 'fundBusers_ledger');
  assert.equal(ledgerUpdate.data.balanceUnits, (63n*10n**18n).toString());
  assert.equal(ledgerUpdate.data.reservedWithdrawalUnits, (21n*10n**18n).toString());
  assert.equal(ledgerUpdate.data.activeWithdrawalRequestId, 'a'.repeat(32));
  assert.equal(ledgerUpdate.data.balanceMigrationStatus, 'VERIFIED');
});
