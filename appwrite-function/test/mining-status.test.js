const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');

const originalRequest = https.request;
const envNames = ['APPWRITE_FUNCTION_PROJECT_ID', 'APPWRITE_FUNCTION_API_ENDPOINT', 'FUNDB_DATABASE_ID', 'FUNDB_MINING_SESSIONS_TABLE_ID'];
const originalEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]));

function installMock(rows = []) {
  const calls = [];
  https.request = (url, options, callback) => {
    const request = new EventEmitter();
    request.write = () => {};
    request.destroy = error => request.emit('error', error);
    request.end = () => {
      const parsed = new URL(url);
      calls.push({ path: parsed.pathname, search: parsed.search, method: options.method });
      let payload = {};
      if (parsed.pathname === '/v1/account' && options.method === 'GET') {
        payload = { $id: 'verified-miner-1' };
      } else if (parsed.pathname === '/v1/tablesdb/fundB_database/tables' && parsed.search.includes('search=mining_sessions') && options.method === 'GET') {
        payload = { tables: [{ $id: 'mining_sessions', name: 'mining_sessions' }] };
      } else if (parsed.pathname.endsWith('/tables/mining_sessions/rows') && options.method === 'GET') {
        payload = { rows, total: rows.length };
      } else {
        const response = new EventEmitter();
        response.statusCode = 404;
        response.setEncoding = () => {};
        queueMicrotask(() => {
          callback(response);
          response.emit('data', JSON.stringify({ message: 'Unexpected route ' + parsed.pathname }));
          response.emit('end');
        });
        return;
      }
      const response = new EventEmitter();
      response.statusCode = 200;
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

function loadHandler() {
  delete require.cache[require.resolve('../index.js')];
  return require('../index.js');
}

async function invoke(bodyJson) {
  const res = makeResponse();
  await loadHandler()({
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

test('mining status is read-only and scoped to the authenticated Appwrite user', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const now = Date.now();
  const rows = [{
    $id: 'session-1',
    user_id: 'verified-miner-1',
    start_time: new Date(now - 60 * 60 * 1000).toISOString(),
    end_time: new Date(now + 23 * 60 * 60 * 1000).toISOString(),
    status: 'active',
    duration_hours: 24,
    reward_points: 0
  }];
  const calls = installMock(rows);
  const res = await invoke({ action: 'miningStatus', userId: 'attacker-selected-user' });

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.ok, true);
  assert.equal(res.payload.sessions.length, 1);
  assert.equal(res.payload.activeSession.id, 'session-1');
  assert.equal(res.payload.activeSession.isActive, true);
  assert.ok(res.payload.activeSession.remainingSeconds > 0);
  assert.equal(res.payload.sessionStartEnabled, false);
  assert.equal(res.payload.rewardClaimEnabled, false);
  assert.equal(res.payload.rewardsEnabled, false);

  const read = calls.find(call => call.path.endsWith('/tables/mining_sessions/rows'));
  assert.ok(read, 'must read the configured mining_sessions table');
  const queries = new URLSearchParams(read.search).getAll('queries[]').map(value => JSON.parse(value));
  const owner = queries.find(query => query.attribute === 'user_id');
  assert.deepEqual(owner.values, ['verified-miner-1'], 'must ignore a user ID supplied by the browser');
  assert.deepEqual(queries.find(query => query.attribute === 'status').values, ['active']);
  assert.ok(queries.some(query => query.method === 'orderDesc' && query.attribute === '$createdAt'), 'must inspect newest active sessions first');
  assert.ok(queries.some(query => query.method === 'limit' && query.values[0] === 100), 'must inspect a wider recent session window');
  assert.equal(calls.filter(call => call.method !== 'GET').length, 0, 'status must never write or mutate a row');
});

test('mining status returns a safe empty state when the authenticated user has no sessions', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  installMock([]);
  const res = await invoke({ action: 'miningStatus' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload.sessions, []);
  assert.equal(res.payload.activeSession, null);
  assert.equal(res.payload.rewardsEnabled, false);
});

test('production website is included in the exact CORS allowlist', async () => {
  const res = makeResponse();
  const origin = 'https://fundb-production-hardening.fundb-mining-website.pages.dev';
  await loadHandler()({
    req: { method: 'OPTIONS', headers: { origin } },
    res,
    log() {},
    error() {}
  });
  assert.equal(res.statusCode, 204);
  assert.equal(res.headers['Access-Control-Allow-Origin'], origin);
  assert.equal(res.headers['Vary'], 'Origin');
});

test.after(() => {
  https.request = originalRequest;
  for (const name of envNames) {
    const value = originalEnv[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test('mining status rejects future-start, expired, and non-24-hour session records', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const now = Date.now();
  const hour = 60 * 60 * 1000;
  const rows = [
    {
      $id: 'future-start',
      user_id: 'verified-miner-1',
      start_time: new Date(now + hour).toISOString(),
      end_time: new Date(now + 25 * hour).toISOString(),
      status: 'active',
      duration_hours: 24
    },
    {
      $id: 'expired',
      user_id: 'verified-miner-1',
      start_time: new Date(now - 25 * hour).toISOString(),
      end_time: new Date(now - hour).toISOString(),
      status: 'active',
      duration_hours: 24
    },
    {
      $id: 'wrong-window',
      user_id: 'verified-miner-1',
      start_time: new Date(now - hour).toISOString(),
      end_time: new Date(now + 24 * hour).toISOString(),
      status: 'active',
      duration_hours: 25
    }
  ];
  installMock(rows);
  const res = await invoke({ action: 'miningStatus' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.activeSession, null);
  assert.equal(res.payload.sessions.every(session => session.isActive === false), true);
  assert.equal(res.payload.rewardsEnabled, false);
});
