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
      const decoded = decodeURIComponent(path.split('?')[1] || '');
      const userMatch = decoded.match(/"attribute":"user_id","values":\["([^"]+)"\]/);
      const ledgerMatch = decoded.match(/"attribute":"userId","values":\["([^"]+)"\]/);
      const scopedSessions = userMatch ? sessions.filter(row => row.user_id === userMatch[1]) : sessions;
      const scopedLedgers = ledgerMatch ? ledgers.filter(row => row.userId === ledgerMatch[1]) : ledgers;
      const scopedAudit = ledgerMatch ? audit.filter(row => row.userId === ledgerMatch[1]) : audit;
      return { rows: tableId === 'mining_sessions' ? scopedSessions :
        (tableId === 'mining_audit_log' ? scopedAudit : scopedLedgers) };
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

test('duplicate active rows remain blocked when ledger cannot identify a unique session', async () => {
  const store = mockStore({
    sessions: [
      { $id:'session-a', user_id:'user-1', start_time:'2026-01-01T00:00:00.000Z', end_time:'2026-01-02T00:00:00.000Z', status:'active' },
      { $id:'session-b', user_id:'user-1', start_time:'2026-01-02T00:00:00.000Z', end_time:'2026-01-03T00:00:00.000Z', status:'active' }
    ],
    ledgers: [{ $id:'ledger-1', userId:'user-1', testnetBalance:0, consecutiveDays:0 }],
    audit: [
      { $id:'audit-start', userId:'user-1', eventType:'SESSION_START', timestamp:'2026-12-11T03:41:54.534Z', amount:0 },
      { $id:'audit-claim', userId:'user-1', eventType:'SESSION_CLAIM', timestamp:'2026-12-12T03:42:00.000Z', amount:3 }
    ]
  });
  await assert.rejects(() => handleMiningAction({ action:'miningStatus', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} }),
    error => error.code === 'DUPLICATE_ACTIVE_SESSIONS' &&
      error.diagnostics.activeSessionCount === 2 &&
      error.diagnostics.ledgerFound === true &&
      error.diagnostics.activeSessions.length === 2 &&
      error.diagnostics.activeSessions[0].id === 'session-a' &&
      error.diagnostics.activeSessions[0].ownerMatchesAuthenticatedUser === true &&
      error.diagnostics.ledgerBalance === 0 &&
      error.diagnostics.recentAuditEvents.length === 2 &&
      error.diagnostics.recentAuditEvents[0].eventType === 'SESSION_CLAIM' &&
      error.diagnostics.recentAuditEvents[1].eventType === 'SESSION_START');
  const auditRead = store.calls.find(call => call.method === 'GET' &&
    call.path.includes('/tables/mining_audit_log/rows?'));
  assert.ok(auditRead, 'duplicate recovery must read the audit table');
  const auditQuery = decodeURIComponent(auditRead.path.split('?')[1] || '');
  assert.ok(auditQuery.includes('"attribute":"userId"') && auditQuery.includes('"values":["user-1"]'),
    'audit history must be restricted to the authenticated storage identity');
  assert.ok(auditQuery.includes('"method":"equal"') && auditQuery.includes('"attribute":"userId"'),
    'audit history must use the indexed user identity filter');
  assert.equal(store.calls.some(call => call.path.endsWith('/operations')), false,
    'duplicate diagnostics must never mutate session, ledger or audit rows');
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


test('the diagnosed staging account receives only the guarded zero-reward duplicate-session recovery', async () => {
  const target = 'staging:6afccb6d00277313a897';
  const store = mockStore({
    sessions: [
      { $id:'b695ecf8-ffd7-4bd8-b1ab-ba299d039199', user_id:target,
        start_time:'2026-12-11T03:41:54.042Z', end_time:'2026-12-12T03:41:54.042Z',
        status:'active', reward_points:0 },
      { $id:'c8f1d360-fcd4-46e7-95f3-1673448acb70', user_id:target,
        start_time:'2026-12-12T06:00:18.664Z', end_time:'2026-12-13T06:00:18.664Z',
        status:'active', reward_points:0 }
    ]
  });
  const result = await handleMiningAction({ action:'miningStatus', userId:target, request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} });
  assert.equal(result.ok, true);
  assert.equal(result.balance, 0);
  assert.equal(result.session.id, 'c8f1d360-fcd4-46e7-95f3-1673448acb70');
  assert.equal(result.session.claimable, true);
  const operations = store.calls.find(call => call.path.endsWith('/operations')).body.operations;
  assert.equal(operations.length, 3);
  assert.deepEqual(operations.map(operation => operation.action), ['update','create','create']);
  assert.equal(operations[0].rowId, 'b695ecf8-ffd7-4bd8-b1ab-ba299d039199');
  assert.deepEqual(operations[0].data, { status:'expired', reward_points:0 });
  assert.equal(operations[1].tableId, 'fundBusers_ledger');
  assert.equal(operations[1].data.userId, target);
  assert.equal(operations[1].data.testnetBalance, 0);
  assert.equal(operations[1].data.sessionStartTime, '2026-12-12T06:00:18.664Z');
  assert.equal(operations[2].data.eventType, 'SESSION_RECOVERY');
  assert.equal(operations[2].data.amount, 0);
});

test('legacy plain-ID sessions migrate once into staging without creating rewards', async () => {
  const plain = '6afccb6d00277313a897';
  const target = 'staging:' + plain;
  const store = mockStore({
    sessions: [
      { $id:'b695ecf8-ffd7-4bd8-b1ab-ba299d039199', user_id:plain,
        start_time:'2026-12-11T03:41:54.042Z', end_time:'2026-12-12T03:41:54.042Z',
        status:'active', reward_points:0 },
      { $id:'c8f1d360-fcd4-46e7-95f3-1673448acb70', user_id:plain,
        start_time:'2026-12-12T06:00:18.664Z', end_time:'2026-12-13T06:00:18.664Z',
        status:'active', reward_points:0 }
    ]
  });
  const result = await handleMiningAction({ action:'miningStatus', userId:target, request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} });
  assert.equal(result.ok, true);
  assert.equal(result.balance, 0);
  assert.equal(result.session.id, 'c8f1d360-fcd4-46e7-95f3-1673448acb70');
  const operations = store.calls.find(call => call.path.endsWith('/operations')).body.operations;
  assert.equal(operations.length, 4);
  assert.deepEqual(operations.map(operation => operation.action), ['update','update','create','create']);
  assert.equal(operations[0].rowId, 'b695ecf8-ffd7-4bd8-b1ab-ba299d039199');
  assert.deepEqual(operations[0].data, { status:'expired', reward_points:0 });
  assert.equal(operations[1].rowId, 'c8f1d360-fcd4-46e7-95f3-1673448acb70');
  assert.deepEqual(operations[1].data, { user_id:target });
  assert.equal(operations[2].data.userId, target);
  assert.equal(operations[2].data.testnetBalance, 0);
  assert.equal(operations[3].data.eventType, 'SESSION_RECOVERY');
  assert.equal(operations[3].data.amount, 0);
});

test('the one-time staging repair never runs for a different account', async () => {
  const target = 'user-not-the-recovery-target';
  const store = mockStore({
    sessions: [
      { $id:'b695ecf8-ffd7-4bd8-b1ab-ba299d039199', user_id:target,
        start_time:'2026-12-11T03:41:54.042Z', end_time:'2026-12-12T03:41:54.042Z',
        status:'active', reward_points:0 },
      { $id:'c8f1d360-fcd4-46e7-95f3-1673448acb70', user_id:target,
        start_time:'2026-12-12T06:00:18.664Z', end_time:'2026-12-13T06:00:18.664Z',
        status:'active', reward_points:0 }
    ]
  });
  await assert.rejects(() => handleMiningAction({ action:'miningStatus', userId:target, request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'mining_audit_log'} }),
    error => error.code === 'DUPLICATE_ACTIVE_SESSIONS');
  assert.equal(store.calls.some(call => call.path.endsWith('/operations')), false);
});
