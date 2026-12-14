'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { handleMiningAction } = require('./mining-api');

const DAY = 24 * 60 * 60 * 1000;
const TABLES = { sessions:'mining_sessions', ledger:'fundBusers_ledger', audit:'mining_audit_log' };
function sessionId(userId, start) {
  return crypto.createHash('sha256')
    .update('fundb-session-start:' + userId + ':' + Math.floor(start / DAY))
    .digest('hex').slice(0, 32);
}
function ledgerId(userId) {
  return crypto.createHash('sha256').update('fundb-ledger:' + userId).digest('hex').slice(0, 32);
}
function claimAuditId(id) {
  return crypto.createHash('sha256').update('fundb-session-claim:' + id).digest('hex').slice(0, 32);
}
function mockStore({ sessions = [], ledgers = [], audit = [] } = {}) {
  const calls = [];
  const request = async (path, method, headers, body) => {
    calls.push({ path, method, body });
    if (path === '/tablesdb/transactions' && method === 'POST') return { $id:'tx-1' };
    if (path.endsWith('/operations') && method === 'POST') return { $id:'tx-1' };
    if (path.endsWith('/tx-1') && method === 'PATCH') return { status:'committed' };
    if (path.includes('/tables/') && path.includes('/rows?') && method === 'GET') {
      const tableId = decodeURIComponent(path.split('/tables/')[1].split('/')[0]);
      const query = decodeURIComponent(path.split('?')[1] || '');
      const match = query.match(/"attribute":"(user_id|userId)","values":\["([^"]+)"\]/);
      const userId = match && match[2];
      const rows = tableId === TABLES.sessions ? sessions :
        tableId === TABLES.ledger ? ledgers : audit;
      return { rows: rows.filter(row => !userId || String(row[tableId === TABLES.sessions ? 'user_id' : 'userId']) === userId) };
    }
    return { rows:[] };
  };
  return { request, calls, sessions, ledgers, audit };
}
function args(store, action, userId='user-1', now=new Date()) {
  return { action, userId, request:store.request, databaseId:'fundB_database',
    headers:{}, tableIds:TABLES, now };
}

test('new mining start creates a 24-hour session with ledger and audit in one transaction', async () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const store = mockStore();
  const result = await handleMiningAction(args(store, 'miningStart', 'user-1', now));
  assert.equal(result.ok, true);
  assert.equal(result.started, true);
  assert.equal(Date.parse(result.session.endTime) - Date.parse(result.session.startTime), DAY);
  const operations = store.calls.find(call => call.path.endsWith('/operations')).body.operations;
  assert.deepEqual(operations.map(item => item.action), ['create','create','create']);
  assert.equal(operations[0].tableId, TABLES.ledger);
  assert.equal(operations[1].tableId, TABLES.sessions);
  assert.equal(operations[2].tableId, TABLES.audit);
  assert.equal(operations[1].data.user_id, 'user-1');
  assert.equal(operations[1].data.duration_hours, 24);
  const reads = store.calls.filter(call => call.method === 'GET');
  assert.ok(reads.length >= 2);
  assert.ok(reads.every(call => decodeURIComponent(call.path).includes('user-1')));
});

test('expired rows still marked active do not appear as live sessions or block a new start', async () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const legacy = [
    { $id:'old-1', user_id:'user-1', start_time:'2026-12-11T03:41:54.042Z',
      end_time:'2026-12-12T03:41:54.042Z', status:'active', reward_points:0 },
    { $id:'old-2', user_id:'user-1', start_time:'2026-12-12T06:00:18.664Z',
      end_time:'2026-12-13T06:00:18.664Z', status:'active', reward_points:0 }
  ];
  const store = mockStore({ sessions:legacy });
  const before = JSON.stringify(legacy);
  const status = await handleMiningAction(args(store, 'miningStatus', 'user-1', now));
  assert.equal(status.session, null);
  assert.equal(status.balance, 0);
  assert.equal(store.calls.some(call => call.path.includes('/operations')), false);
  const started = await handleMiningAction(args(store, 'miningStart', 'user-1', now));
  assert.equal(started.started, true);
  const operations = store.calls.filter(call => call.path.endsWith('/operations')).at(-1).body.operations;
  assert.equal(operations.some(item => item.action === 'update' && item.tableId === TABLES.sessions), false);
  assert.equal(JSON.stringify(legacy), before, 'legacy session rows are never rewritten or transferred');
});

test('an expired legacy active row without a ledger cannot be claimed or earn a fabricated reward', async () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const store = mockStore({ sessions:[{
    $id:'legacy-without-ledger', user_id:'user-1',
    start_time:'2026-12-12T06:00:18.664Z', end_time:'2026-12-13T06:00:18.664Z',
    status:'active', reward_points:0
  }] });
  await assert.rejects(() => handleMiningAction(args(store, 'miningClaim', 'user-1', now)),
    error => error.code === 'NO_CLAIMABLE_SESSION');
  assert.equal(store.calls.some(call => call.path.includes('/operations')), false);
});

test('status is read-only and exposes a ledger-matched expired session as claimable', async () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const start = '2026-12-12T06:00:18.664Z';
  const end = '2026-12-13T06:00:18.664Z';
  const store = mockStore({
    sessions:[{ $id:'session-1', user_id:'user-1', start_time:start, end_time:end, status:'active', reward_points:0 }],
    ledgers:[{ $id:'ledger-1', userId:'user-1', testnetBalance:2, consecutiveDays:0,
      sessionStartTime:start, sessionEndTime:end }]
  });
  const result = await handleMiningAction(args(store, 'miningStatus', 'user-1', now));
  assert.equal(result.session.id, 'session-1');
  assert.equal(result.session.claimable, true);
  assert.equal(result.session.remainingMs, 0);
  assert.equal(result.balance, 2);
  assert.equal(store.calls.some(call => call.path.includes('/operations')), false);
});

test('repeated miningStart is idempotent for a verified running session', async () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const start = new Date(now.getTime() - 60_000);
  const end = new Date(start.getTime() + DAY);
  const id = sessionId('user-1', start.getTime());
  const store = mockStore({
    sessions:[{ $id:id, user_id:'user-1', start_time:start.toISOString(), end_time:end.toISOString(),
      status:'active', reward_points:0 }],
    ledgers:[{ $id:'ledger-1', userId:'user-1', testnetBalance:4.5, consecutiveDays:2,
      sessionStartTime:start.toISOString(), sessionEndTime:end.toISOString() }]
  });
  const result = await handleMiningAction(args(store, 'miningStart', 'user-1', now));
  assert.equal(result.idempotent, true);
  assert.equal(result.session.id, id);
  assert.equal(store.calls.some(call => call.path.includes('/operations')), false);
});

test('claim credits a ledger-matched expired session exactly once in one transaction', async () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const start = '2026-12-12T06:00:18.664Z';
  const end = '2026-12-13T06:00:18.664Z';
  const store = mockStore({
    sessions:[{ $id:'claim-session', user_id:'user-1', start_time:start, end_time:end,
      status:'active', reward_points:0 }],
    ledgers:[{ $id:'ledger-1', userId:'user-1', testnetBalance:4, consecutiveDays:0,
      sessionStartTime:start, sessionEndTime:end }]
  });
  const result = await handleMiningAction(args(store, 'miningClaim', 'user-1', now));
  assert.equal(result.claimed, true);
  assert.equal(result.amount, 3);
  assert.equal(result.balance, 7);
  const operations = store.calls.find(call => call.path.endsWith('/operations')).body.operations;
  assert.deepEqual(operations.map(item => item.action), ['update','update','create']);
  assert.equal(operations[0].data.status, 'completed');
  assert.equal(operations[0].data.reward_points, 3);
  assert.equal(operations[1].data.testnetBalance, 7);
  assert.equal(operations[2].rowId, claimAuditId('claim-session'));
  assert.equal(operations[2].data.eventType, 'SESSION_CLAIM');
});

test('a deterministic existing claim audit blocks a duplicate claim before any write', async () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const start = '2026-12-12T06:00:18.664Z';
  const end = '2026-12-13T06:00:18.664Z';
  const store = mockStore({
    sessions:[{ $id:'claimed-session', user_id:'user-1', start_time:start, end_time:end,
      status:'active', reward_points:0 }],
    ledgers:[{ $id:'ledger-1', userId:'user-1', testnetBalance:7, consecutiveDays:1,
      sessionStartTime:start, sessionEndTime:end }],
    audit:[{ $id:claimAuditId('claimed-session'), userId:'user-1',
      eventType:'SESSION_CLAIM', amount:3, timestamp:now.toISOString() }]
  });
  await assert.rejects(() => handleMiningAction(args(store, 'miningClaim', 'user-1', now)),
    error => error.code === 'SESSION_ALREADY_CLAIMED');
  assert.equal(store.calls.some(call => call.path.includes('/operations')), false);
});

test('a running session without a matching ledger fails closed', async () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const start = new Date(now.getTime() - 1000);
  const store = mockStore({ sessions:[{
    $id:'orphan-live', user_id:'user-1', start_time:start.toISOString(),
    end_time:new Date(start.getTime()+DAY).toISOString(), status:'active', reward_points:0
  }] });
  await assert.rejects(() => handleMiningAction(args(store, 'miningStatus', 'user-1', now)),
    error => error.code === 'SESSION_LEDGER_MISMATCH');
  assert.equal(store.calls.some(call => call.path.includes('/operations')), false);
});

test('multiple ledgers fail closed before any mining write', async () => {
  const store = mockStore({ ledgers:[
    { $id:'ledger-a', userId:'user-1', testnetBalance:1 },
    { $id:'ledger-b', userId:'user-1', testnetBalance:2 }
  ] });
  await assert.rejects(() => handleMiningAction(args(store, 'miningStart', 'user-1')),
    error => error.code === 'DUPLICATE_MINING_LEDGER');
  assert.equal(store.calls.some(call => call.path.includes('/operations')), false);
});
