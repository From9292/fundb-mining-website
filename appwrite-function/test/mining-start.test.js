const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');

const originalRequest = https.request;
const envNames = [
  'APPWRITE_FUNCTION_PROJECT_ID',
  'APPWRITE_FUNCTION_API_ENDPOINT',
  'FUNDB_DATABASE_ID',
  'FUNDB_MINING_LOCKS_TABLE_ID',
  'FUNDB_MINING_SESSIONS_TABLE_ID'
];
const originalEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]));

function installMock({ sessions = [], lock = null, auditClaimed = false, rewardTablesUnavailable = false } = {}) {
  const calls = [];
  https.request = (url, options, callback) => {
    const request = new EventEmitter();
    let rawBody = '';
    request.write = chunk => { rawBody += chunk; };
    request.destroy = error => request.emit('error', error);
    request.end = () => {
      const parsed = new URL(url);
      let payload = {};
      let statusCode = 200;
      if (parsed.pathname === '/v1/account' && options.method === 'GET') {
        payload = { $id: 'verified-miner-1' };
      } else if (parsed.pathname === '/v1/tablesdb/fundB_database/tables' && parsed.search.includes('search=mining_sessions') && options.method === 'GET') {
        payload = { tables: [{ $id: 'mining_sessions', name: 'mining_sessions' }] };
      } else if (parsed.pathname === '/v1/tablesdb/fundB_database/tables' && parsed.search.includes('search=users_ledger') && options.method === 'GET') {
        if (rewardTablesUnavailable) {
          statusCode = 404;
          payload = { type: 'table_not_found', message: 'Optional reward table unavailable' };
        } else {
          payload = { tables: [{ $id: 'users_ledger_internal', name: 'users_ledger' }] };
        }
      } else if (parsed.pathname === '/v1/tablesdb/fundB_database/tables' && parsed.search.includes('search=mining_audit_log') && options.method === 'GET') {
        payload = { tables: [{ $id: 'mining_audit_internal', name: 'mining_audit_log' }] };
      } else if (parsed.pathname.endsWith('/tables/users_ledger_internal') && options.method === 'GET') {
        payload = { columns: [
          { key: 'userId', type: 'string' }, { key: 'testnetBalance', type: 'double' },
          { key: 'sessionStartTime', type: 'datetime' }, { key: 'sessionEndTime', type: 'datetime' },
          { key: 'adCompletionsToday', type: 'integer' },
          { key: 'consecutiveDays', type: 'integer' }, { key: 'lastClaimAt', type: 'datetime' }
        ] };
      } else if (parsed.pathname.endsWith('/tables/mining_audit_internal') && options.method === 'GET') {
        payload = { columns: [
          { key: 'userId', type: 'string' }, { key: 'eventType', type: 'string' },
          { key: 'amount', type: 'double' }, { key: 'txHash', type: 'string' },
          { key: 'timestamp', type: 'datetime' }
        ] };
      } else if (parsed.pathname.endsWith('/tables/users_ledger_internal/rows') && options.method === 'GET') {
        payload = { rows: [] };
      } else if (parsed.pathname.includes('/tables/mining_audit_internal/rows/') && options.method === 'GET') {
        if (auditClaimed) payload = { $id: parsed.pathname.split('/').pop(), eventType: 'SESSION_CLAIM' };
        else { statusCode = 404; payload = { type: 'row_not_found', message: 'Row not found' }; }
      } else if (parsed.pathname.endsWith('/tables/mining_sessions/rows') && options.method === 'GET') {
        payload = { rows: sessions };
      } else if (parsed.pathname.endsWith('/tables/mining_session_locks/rows/')) {
        statusCode = 404;
      } else if (parsed.pathname.includes('/tables/mining_session_locks/rows/')) {
        if (options.method === 'GET' && lock) payload = lock;
        else if (options.method === 'GET') statusCode = 404;
      } else if (parsed.pathname === '/v1/tablesdb/transactions' && options.method === 'POST') {
        payload = { $id: 'tx-mining-test' };
      } else if (parsed.pathname.endsWith('/transactions/tx-mining-test/operations') && options.method === 'POST') {
        payload = { $id: 'tx-mining-test', operations: 2 };
      } else if (parsed.pathname.endsWith('/transactions/tx-mining-test') && options.method === 'PATCH') {
        payload = { $id: 'tx-mining-test', status: 'committed' };
      } else {
        statusCode = 404;
        payload = { message: 'Unexpected route ' + parsed.pathname };
      }
      calls.push({
        path: parsed.pathname,
        method: options.method,
        body: rawBody ? JSON.parse(rawBody) : null
      });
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
  return calls;
}

function makeResponse() {
  return {
    statusCode: null,
    payload: null,
    json(value, status, headers) {
      this.payload = value;
      this.statusCode = status;
      this.headers = headers;
      return value;
    },
    text(value, status, headers) {
      this.payload = value;
      this.statusCode = status;
      this.headers = headers;
      return value;
    }
  };
}

async function invoke(bodyJson = { action: 'miningStart' }) {
  const res = makeResponse();
  delete require.cache[require.resolve('../index.js')];
  await require('../index.js')({
    req: {
      method: 'POST',
      headers: {
        origin: 'https://fundb-production-hardening.fundb-mining-website.pages.dev',
        'x-appwrite-user-jwt': 'test-user-jwt',
        'x-appwrite-key': 'test-function-key'
      },
      bodyJson
    },
    res,
    log() {},
    error() {}
  });
  return res;
}

test('mining start uses the confirmed protective lock-table ID when no override is set', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  delete process.env.FUNDB_MINING_LOCKS_TABLE_ID;
  const calls = installMock();
  const res = await invoke();
  assert.equal(res.statusCode, 201);
  assert.equal(res.payload.ok, true);
  const operationsCall = calls.find(call => call.path.endsWith('/transactions/tx-mining-test/operations'));
  assert.ok(operationsCall);
  assert.equal(operationsCall.body.operations[0].tableId, '6b1a7f72001b95d516eb');
});

test('mining start creates one ad-free 24-hour zero-reward session transactionally', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  process.env.FUNDB_MINING_LOCKS_TABLE_ID = 'mining_session_locks';
  const calls = installMock();
  const res = await invoke({ action: 'miningStart', userId: 'attacker-selected-user', duration_hours: 1 });
  assert.equal(res.statusCode, 201);
  assert.equal(res.payload.ok, true);
  assert.equal(res.payload.session.durationHours, 24);
  assert.equal(Date.parse(res.payload.session.endTime) - Date.parse(res.payload.session.startTime), 24 * 60 * 60 * 1000);
  assert.equal(res.payload.adRequired, false);
  assert.equal(res.payload.rewardPoints, 0);
  assert.equal(res.payload.confirmedBalance, 0);
  assert.equal(res.payload.rewardsEnabled, true);
  assert.equal(res.payload.rewardClaimEnabled, false);
  assert.equal(res.payload.transferable, false);

  const operationsCall = calls.find(call => call.path.endsWith('/transactions/tx-mining-test/operations'));
  assert.ok(operationsCall);
  assert.equal(operationsCall.body.operations.length, 2);
  const [lockOperation, sessionOperation] = operationsCall.body.operations;
  assert.equal(lockOperation.action, 'create');
  assert.equal(lockOperation.tableId, 'mining_session_locks');
  assert.equal(lockOperation.data.user_id, 'verified-miner-1');
  assert.equal(sessionOperation.action, 'create');
  assert.equal(sessionOperation.tableId, 'mining_sessions');
  assert.equal(sessionOperation.data.user_id, 'verified-miner-1');
  assert.equal(sessionOperation.data.duration_hours, 24);
  assert.equal(sessionOperation.data.reward_points, 0);
  assert.equal(sessionOperation.data.status, 'active');
  assert.equal(calls.some(call => call.path.endsWith('/transactions/tx-mining-test') && call.body && call.body.commit), true);
  assert.equal(calls.some(call => call.method === 'POST' && call.path.endsWith('/tables/mining_sessions/rows')), false);
});

test('free mining start succeeds when the optional reward ledger is unavailable', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  process.env.FUNDB_MINING_LOCKS_TABLE_ID = 'mining_session_locks';
  const calls = installMock({ rewardTablesUnavailable: true });
  const res = await invoke();
  assert.equal(res.statusCode, 201);
  assert.equal(res.payload.ok, true);
  assert.equal(res.payload.adRequired, false);
  assert.equal(res.payload.rewardLedgerReady, false);
  assert.equal(res.payload.rewardsEnabled, false);
  const transaction = calls.find(call => call.path.endsWith('/transactions/tx-mining-test/operations'));
  assert.ok(transaction);
  assert.equal(transaction.body.operations.length, 2);
  assert.equal(transaction.body.operations.some(operation => operation.tableId === 'users_ledger_internal'), false);
});

test('mining start rejects an already active session without creating a transaction', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  process.env.FUNDB_MINING_LOCKS_TABLE_ID = 'mining_session_locks';
  const calls = installMock({
    sessions: [{
      $id: 'active-session',
      user_id: 'verified-miner-1',
      status: 'active',
      end_time: new Date(Date.now() + 60 * 60 * 1000).toISOString()
    }]
  });
  const res = await invoke();
  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.code, 'ACTIVE_MINING_SESSION_EXISTS');
  assert.equal(calls.some(call => call.path.includes('/transactions')), false);
});

test('mining start rejects a live lock even if the history query is empty', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  process.env.FUNDB_MINING_LOCKS_TABLE_ID = 'mining_session_locks';
  const calls = installMock({
    lock: {
      $id: 'existing-lock',
      user_id: 'verified-miner-1',
      session_id: 'existing-session',
      lock_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString()
    }
  });
  const res = await invoke();
  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.code, 'ACTIVE_MINING_SESSION_EXISTS');
  assert.equal(calls.some(call => call.path.includes('/transactions')), false);
});

test('mining start reuses an expired lock row instead of creating a duplicate lock', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  process.env.FUNDB_MINING_LOCKS_TABLE_ID = 'mining_session_locks';
  const calls = installMock({
    lock: {
      $id: 'existing-lock',
      user_id: 'verified-miner-1',
      session_id: 'old-session',
      lock_expires_at: new Date(Date.now() - 60 * 1000).toISOString()
    }
  });
  const res = await invoke();
  assert.equal(res.statusCode, 201);
  const operationsCall = calls.find(call => call.path.endsWith('/transactions/tx-mining-test/operations'));
  assert.ok(operationsCall);
  assert.equal(operationsCall.body.operations[0].action, 'update');
  assert.match(operationsCall.body.operations[0].rowId, /^[a-f0-9]{36}$/);
  assert.equal(operationsCall.body.operations[1].action, 'create');
});

test('mining start blocks a completed session until its claim audit marker exists', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  process.env.FUNDB_MINING_LOCKS_TABLE_ID = 'mining_session_locks';
  const end = Date.now() - 60_000;
  const calls = installMock({
    sessions: [{
      $id: 'completed-session',
      user_id: 'verified-miner-1',
      start_time: new Date(end - 24 * 60 * 60 * 1000).toISOString(),
      end_time: new Date(end).toISOString(),
      status: 'active',
      duration_hours: 24
    }]
  });
  const res = await invoke();
  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.code, 'MINING_CLAIM_REQUIRED');
  assert.equal(res.payload.claimRequired, true);
  assert.equal(calls.some(call => call.path.includes('/transactions')), false);
});

test.after(() => {
  https.request = originalRequest;
  for (const name of envNames) {
    const value = originalEnv[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});
