'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');

const originalRequest = https.request;
const originalEnv = {
  APPWRITE_FUNCTION_PROJECT_ID: process.env.APPWRITE_FUNCTION_PROJECT_ID,
  APPWRITE_FUNCTION_API_ENDPOINT: process.env.APPWRITE_FUNCTION_API_ENDPOINT,
  FUNDB_DATABASE_ID: process.env.FUNDB_DATABASE_ID,
  FUNBDATAID: process.env.FUNBDATAID,
  FUNDB_ALLOWED_ORIGIN: process.env.FUNDB_ALLOWED_ORIGIN
};

process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-route-test-project';
process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
process.env.FUNDB_DATABASE_ID = 'fundB_database';
process.env.FUNDB_ALLOWED_ORIGIN = 'FUNDB_ALLOWED_ORIGIN';
delete process.env.FUNBDATAID;

function makeStore({ sessions = [], ledgers = [], audit = [] } = {}) {
  const state = { sessions: structuredClone(sessions), ledgers: structuredClone(ledgers), audit: structuredClone(audit) };
  const calls = [];
  https.request = (url, options, callback) => {
    const request = new EventEmitter();
    const chunks = [];
    request.write = chunk => chunks.push(Buffer.from(chunk));
    request.destroy = error => request.emit('error', error);
    request.end = () => {
      const parsed = new URL(url);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
      const call = { path: parsed.pathname, search: parsed.search, method: options.method, body };
      calls.push(call);
      let statusCode = 200;
      let payload = {};

      if (parsed.pathname === '/v1/account') {
        payload = { $id: 'route-test-user' };
      } else if (/\/tablesdb\/fundB_database\/tables\/[^/]+\/rows$/.test(parsed.pathname)) {
        const tableId = parsed.pathname.split('/').slice(-2)[0];
        const bucket = tableId === 'mining_sessions' ? state.sessions :
          tableId === 'fundBusers_ledger' ? state.ledgers :
          tableId === 'mining_audit_log' ? state.audit : null;
        if (!bucket) {
          statusCode = 404;
          payload = { type: 'table_not_found', message: 'Unknown test table' };
        } else {
          payload = { rows: bucket, total: bucket.length };
        }
      } else if (parsed.pathname === '/v1/tablesdb/transactions' && options.method === 'POST') {
        payload = { $id: 'test-transaction' };
      } else if (parsed.pathname === '/v1/tablesdb/transactions/test-transaction/operations' && options.method === 'POST') {
        state.pendingOperations = body.operations;
        payload = {};
      } else if (parsed.pathname === '/v1/tablesdb/transactions/test-transaction' && options.method === 'PATCH') {
        if (body && body.commit) {
          for (const operation of state.pendingOperations || []) {
            const target = operation.tableId === 'mining_sessions' ? state.sessions :
              operation.tableId === 'fundBusers_ledger' ? state.ledgers :
              operation.tableId === 'mining_audit_log' ? state.audit : null;
            if (!target) continue;
            if (operation.action === 'create') target.push({ $id: operation.rowId, ...operation.data });
            if (operation.action === 'update') {
              const row = target.find(item => item.$id === operation.rowId);
              if (row) Object.assign(row, operation.data);
            }
          }
        }
        payload = {};
      } else {
        statusCode = 500;
        payload = { type: 'unexpected_test_request', message: 'Unexpected Appwrite request: ' + parsed.pathname };
      }

      const response = new EventEmitter();
      response.statusCode = statusCode;
      response.setEncoding = () => {};
      queueMicrotask(() => {
        callback(response);
        response.emit('data', JSON.stringify(payload));
        response.emit('end');
      });
    };
    return request;
  };
  return { state, calls };
}

function makeResponse() {
  return {
    statusCode: null,
    payload: null,
    headers: null,
    json(payload, statusCode, headers) {
      this.payload = payload;
      this.statusCode = statusCode;
      this.headers = headers;
      return payload;
    },
    text(payload, statusCode, headers) {
      this.payload = payload;
      this.statusCode = statusCode;
      this.headers = headers;
      return payload;
    }
  };
}

async function invoke(action, origin = 'https://fundb-mining-minimal-repair-staging.fundb-mining-website.pages.dev', withJwt = true) {
  const res = makeResponse();
  delete require.cache[require.resolve('../index.js')];
  const handler = require('../index.js');
  await handler({
    req: {
      method: 'POST',
      headers: {
        origin,
        'x-appwrite-user-jwt': withJwt ? 'verified-test-jwt' : '',
        'x-appwrite-key': 'test-function-key'
      },
      bodyJson: { action }
    },
    res,
    log() {},
    error() {}
  });
  return res;
}

test('authenticated miningStatus reaches the handler in the preview-only storage namespace and stays read-only', async () => {
  const store = makeStore();
  const response = await invoke('miningStatus');
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.ok, true);
  assert.equal(response.payload.session, null);
  assert.equal(response.payload.balance, 0);
  assert.equal(response.headers['Access-Control-Allow-Origin'],
    'https://fundb-mining-minimal-repair-staging.fundb-mining-website.pages.dev');
  const sessionQuery = store.calls.find(call => call.path.endsWith('/tables/mining_sessions/rows'));
  const ledgerQuery = store.calls.find(call => call.path.endsWith('/tables/fundBusers_ledger/rows'));
  assert.ok(decodeURIComponent(sessionQuery.search).includes('"values":["staging:route-test-user"]'));
  assert.ok(decodeURIComponent(ledgerQuery.search).includes('"values":["staging:route-test-user"]'));
  assert.equal(store.calls.some(call => call.path.includes('/transactions')), false);
});

test('withdrawalStatus is server-authoritative and read-only while distributor configuration is absent', async () => {
  const store = makeStore({
    ledgers: [{
      $id: 'ledger-row',
      userId: 'staging:route-test-user',
      testnetBalance: 25,
      consecutiveDays: 7,
      lastWeeklyWithdrawalAt: null
    }]
  });
  const response = await invoke('withdrawalStatus');
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.ok, true);
  assert.equal(response.payload.eligible, true);
  assert.equal(response.payload.withdrawalEnabled, false);
  assert.equal(response.payload.distributorConfigured, false);
  assert.equal(response.payload.minimumAmount, 21);
  assert.equal(response.payload.maximumAmount, 105);
  assert.equal(store.calls.some(call => call.path.includes('/transactions')), false);
});

test('withdrawalStatus rejects users without the seven-day main-mining streak', async () => {
  const store = makeStore({
    ledgers: [{
      $id: 'ledger-row',
      userId: 'staging:route-test-user',
      testnetBalance: 500,
      consecutiveDays: 6
    }]
  });
  const response = await invoke('withdrawalStatus');
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.eligible, false);
  assert.equal(response.payload.reason, 'SEVEN_DAY_MINING_STREAK_REQUIRED');
  assert.equal(response.payload.withdrawalEnabled, false);
  assert.equal(store.calls.some(call => call.path.includes('/transactions')), false);
});

test('authenticated miningStart creates a server-timed session and ledger in one transaction', async () => {
  const store = makeStore();
  const response = await invoke('miningStart');
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.started, true);
  assert.equal(Date.parse(response.payload.session.endTime) - Date.parse(response.payload.session.startTime), 86400000);
  assert.equal(store.state.sessions.length, 1);
  assert.equal(store.state.sessions[0].user_id, 'staging:route-test-user');
  assert.equal(store.state.ledgers.length, 1);
  assert.equal(store.state.ledgers[0].userId, 'staging:route-test-user');
  assert.equal(store.state.audit.length, 1);
  assert.equal(store.calls.filter(call => call.path.endsWith('/transactions/test-transaction/operations')).length, 1);
});

test('authenticated miningClaim credits exactly 3 tFUNDB for the matching expired ledger session', async () => {
  const start = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  const end = new Date(Date.parse(start) + 86400000).toISOString();
  const store = makeStore({
    sessions: [{ $id: 'expired-session', user_id: 'staging:route-test-user', start_time: start, end_time: end, status: 'active', reward_points: 0 }],
    ledgers: [{ $id: 'ledger-row', userId: 'staging:route-test-user', testnetBalance: 0, consecutiveDays: 0, sessionStartTime: start, sessionEndTime: end }]
  });
  const response = await invoke('miningClaim');
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.claimed, true);
  assert.equal(response.payload.amount, 3);
  assert.equal(response.payload.balance, 3);
  assert.equal(store.state.sessions[0].status, 'completed');
  assert.equal(store.state.sessions[0].reward_points, 3);
  assert.equal(store.state.ledgers[0].testnetBalance, 3);
  assert.equal(store.state.audit.filter(row => row.eventType === 'SESSION_CLAIM').length, 1);
});

test('mining actions cannot run without an Appwrite-verified user JWT', async () => {
  const store = makeStore();
  const response = await invoke('miningStatus', undefined, false);
  assert.equal(response.statusCode, 401);
  assert.equal(store.calls.length, 0);
});

test.after(() => {
  https.request = originalRequest;
  for (const [name, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});
