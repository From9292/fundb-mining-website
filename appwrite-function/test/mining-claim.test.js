'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');

const originalRequest = https.request;
const envNames = [
  'APPWRITE_FUNCTION_PROJECT_ID',
  'APPWRITE_FUNCTION_API_ENDPOINT',
  'FUNDB_DATABASE_ID',
  'FUNDB_ALLOWED_ORIGIN',
  'FUNDB_ADMIN_USER_IDS'
];
const originalEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]));

function sessionIdForAudit(sessionId) {
  return crypto.createHash('sha256')
    .update('fundb-session-claim:' + sessionId, 'utf8')
    .digest('hex').slice(0, 36);
}

function installMock({ sessions, ledger, auditExists = false, schemaValid = true, conflict = false, withdrawalRows = [], withdrawalSchemaValid = true, withdrawalRequest = null } = {}) {
  const calls = [];
  let auditReadCount = 0;
  https.request = (url, options, callback) => {
    const request = new EventEmitter();
    let rawBody = '';
    request.write = chunk => { rawBody += chunk; };
    request.destroy = error => request.emit('error', error);
    request.end = () => {
      const parsed = new URL(url);
      const path = parsed.pathname;
      const method = options.method;
      const body = rawBody ? JSON.parse(rawBody) : null;
      calls.push({ path, method, body });
      let statusCode = 200;
      let payload = {};

      if (path === '/v1/account' && method === 'GET') {
        payload = { $id: 'verified-miner-1' };
      } else if (path === '/v1/tablesdb/fundB_database/tables' && parsed.search.includes('search=mining_sessions')) {
        payload = { tables: [{ $id: 'mining_sessions', name: 'mining_sessions' }] };
      } else if (path === '/v1/tablesdb/fundB_database/tables' && parsed.search.includes('search=users_ledger')) {
        payload = { tables: [{ $id: 'users_ledger_internal', name: 'users_ledger' }] };
      } else if (path === '/v1/tablesdb/fundB_database/tables' && parsed.search.includes('search=mining_audit_log')) {
        payload = { tables: [{ $id: 'mining_audit_internal', name: 'mining_audit_log' }] };
      } else if (path.endsWith('/tables/users_ledger_internal') && method === 'GET') {
        payload = { columns: [
          { key: 'userId', type: 'string' },
          { key: 'testnetBalance', type: schemaValid ? 'double' : 'string' },
          { key: 'sessionStartTime', type: 'datetime' },
          { key: 'sessionEndTime', type: 'datetime' },
          { key: 'adCompletionsToday', type: 'integer' },
          { key: 'consecutiveDays', type: 'integer' },
          { key: 'lastClaimAt', type: 'datetime' }
        ] };
      } else if (path.endsWith('/tables/mining_audit_internal') && method === 'GET') {
        payload = { columns: [
          { key: 'userId', type: 'string' },
          { key: 'eventType', type: 'string' },
          { key: 'amount', type: 'double' },
          { key: 'txHash', type: 'string' },
          { key: 'timestamp', type: 'datetime' }
        ] };
      } else if (path === '/v1/tablesdb/fundB_database/tables' && parsed.search.includes('search=fundB%20withdrawal')) {
        payload = { tables: [{ $id: 'withdrawal_internal', name: 'fundB withdrawal' }] };
      } else if (path.endsWith('/tables/withdrawal_internal') && method === 'GET') {
        payload = { columns: [
          { key: 'userId', type: 'string' },
          { key: 'destinationAddress', type: 'string' },
          { key: 'amount', type: 'double' },
          { key: 'status', type: 'string' },
          { key: 'bscTestnetTxHash', type: withdrawalSchemaValid ? 'string' : 'integer' }
        ] };
      } else if (path.endsWith('/tables/withdrawal_internal/rows') && method === 'GET') {
        payload = { rows: withdrawalRows, total: withdrawalRows.length };
      } else if (path.includes('/tables/withdrawal_internal/rows/') && method === 'GET') {
        if (withdrawalRequest) payload = withdrawalRequest;
        else {
          statusCode = 404;
          payload = { type: 'row_not_found', message: 'Row not found' };
        }
      } else if (path.endsWith('/tables/mining_sessions/rows') && method === 'GET') {
        payload = { rows: sessions || [] };
      } else if (path.includes('/tables/mining_audit_internal/rows/') && method === 'GET') {
        auditReadCount += 1;
        if (auditExists || (conflict && auditReadCount > 1)) {
          payload = { $id: path.split('/').pop(), userId: 'verified-miner-1', eventType: 'SESSION_CLAIM', amount: 3 };
        } else {
          statusCode = 404;
          payload = { type: 'row_not_found', message: 'Row not found' };
        }
      } else if (path.endsWith('/tables/users_ledger_internal/rows') && method === 'GET') {
        payload = { rows: ledger ? [ledger] : [] };
      } else if (path === '/v1/tablesdb/transactions' && method === 'POST') {
        payload = { $id: 'tx-claim-test' };
      } else if (path.endsWith('/transactions/tx-claim-test/operations') && method === 'POST') {
        payload = { $id: 'tx-claim-test' };
        if (conflict) {
          statusCode = 409;
          payload = { type: 'transaction_conflict', message: 'Transaction conflict' };
        }
      } else if (path.endsWith('/transactions/tx-claim-test') && method === 'PATCH') {
        payload = { $id: 'tx-claim-test', status: 'committed' };
      } else {
        statusCode = 404;
        payload = { type: 'unexpected_route', message: 'Unexpected route ' + path };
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

async function invoke(
  bodyJson = { action: 'miningClaim' },
  origin = 'https://feat-free-mining-status-api.fundb-mining-website.pages.dev',
  method = 'POST'
) {
  const res = makeResponse();
  delete require.cache[require.resolve('../index.js')];
  await require('../index.js')({
    req: {
      method,
      headers: {
        origin,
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

function expiredSession(id = 'expired-session-1') {
  const end = Date.now() - 60_000;
  const start = end - 24 * 60 * 60 * 1000;
  return {
    $id: id,
    user_id: 'verified-miner-1',
    start_time: new Date(start).toISOString(),
    end_time: new Date(end).toISOString(),
    status: 'active',
    duration_hours: 24,
    reward_points: 0
  };
}

test('claim atomically credits exactly 3 tFUNDB and writes one audit row', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const calls = installMock({
    sessions: [expiredSession()],
    ledger: {
      $id: 'ledger-row-1',
      userId: 'verified-miner-1',
      testnetBalance: 1.25,
    }
  });
  const res = await invoke();
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.claimed, true);
  assert.equal(res.payload.claimedAmount, 3);
  assert.equal(res.payload.confirmedBalance, 4.25);

  const operationsCall = calls.find(call => call.path.endsWith('/transactions/tx-claim-test/operations'));
  assert.ok(operationsCall);
  assert.equal(operationsCall.body.operations.length, 2);
  const [ledgerOperation, auditOperation] = operationsCall.body.operations;
  assert.equal(ledgerOperation.action, 'update');
  assert.equal(ledgerOperation.tableId, 'users_ledger_internal');
  assert.equal(ledgerOperation.data.testnetBalance, 4.25);
  assert.equal(auditOperation.action, 'create');
  assert.equal(auditOperation.tableId, 'mining_audit_internal');
  assert.equal(auditOperation.data.userId, 'verified-miner-1');
  assert.equal(auditOperation.data.eventType, 'SESSION_CLAIM');
  assert.equal(auditOperation.data.amount, 3);
  assert.equal(auditOperation.data.txHash, '');
  assert.equal(calls.some(call => call.method === 'PATCH' && call.body && call.body.commit), true);
});

test('claim rejects an unfinished 24-hour session without a transaction', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const session = expiredSession();
  session.end_time = new Date(Date.now() + 60_000).toISOString();
  session.start_time = new Date(Date.parse(session.end_time) - 24 * 60 * 60 * 1000).toISOString();
  const calls = installMock({ sessions: [session] });
  const res = await invoke();
  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.code, 'MINING_REWARD_NOT_CLAIMABLE');
  assert.equal(calls.some(call => call.path.includes('/transactions')), false);
});

test('claim rejects a session with invalid duration or timestamp', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const session = expiredSession();
  session.start_time = new Date(Date.parse(session.end_time) - 23 * 60 * 60 * 1000).toISOString();
  const calls = installMock({ sessions: [session] });
  const res = await invoke();
  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.code, 'MINING_REWARD_NOT_CLAIMABLE');
  assert.equal(calls.some(call => call.path.includes('/transactions')), false);
});

test('claim refuses to write when existing ledger schema is incompatible', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const calls = installMock({ sessions: [expiredSession()], schemaValid: false });
  const res = await invoke();
  assert.equal(res.statusCode, 500);
  assert.equal(calls.some(call => call.path.includes('/transactions')), false);
});

test('claim is idempotently rejected when its deterministic audit row already exists', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const calls = installMock({ sessions: [expiredSession()], auditExists: true });
  const res = await invoke();
  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.code, 'MINING_REWARD_ALREADY_CLAIMED');
  assert.equal(calls.some(call => call.path.includes('/transactions')), false);
});

test('concurrent duplicate claim loses safely without a second credit', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const calls = installMock({
    sessions: [expiredSession()],
    ledger: {
      $id: 'ledger-row-1',
      userId: 'verified-miner-1',
      testnetBalance: 1,
    },
    conflict: true
  });
  const res = await invoke();
  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.code, 'MINING_REWARD_ALREADY_CLAIMED');
  assert.equal(calls.filter(call => call.path.endsWith('/transactions/tx-claim-test/operations')).length, 1);
});

test('claim creates the first private ledger row and audit marker in the same transaction', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const calls = installMock({ sessions: [expiredSession()], ledger: null });
  const res = await invoke();
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.confirmedBalance, 3);
  const operationsCall = calls.find(call => call.path.endsWith('/transactions/tx-claim-test/operations'));
  assert.equal(operationsCall.body.operations[0].action, 'create');
  assert.equal(operationsCall.body.operations[0].data.userId, 'verified-miner-1');
  assert.equal(operationsCall.body.operations[0].data.testnetBalance, 3);
  assert.equal(operationsCall.body.operations[1].action, 'create');
});

test('claim advances the authenticated main-mining streak and persists day seven atomically', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const session = expiredSession('streak-session-7');
  const priorClaim = new Date(Date.parse(session.start_time) - 60 * 60 * 1000).toISOString();
  const calls = installMock({
    sessions: [session],
    ledger: {
      $id: 'ledger-row-streak',
      userId: 'verified-miner-1',
      testnetBalance: 18,
      consecutiveDays: 6,
      lastClaimAt: priorClaim
    }
  });
  const res = await invoke();
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.consecutiveDays, 7);
  assert.equal(res.payload.withdrawalStreakComplete, true);
  const operationsCall = calls.find(call => call.path.endsWith('/transactions/tx-claim-test/operations'));
  assert.ok(operationsCall);
  const ledgerOperation = operationsCall.body.operations.find(operation => operation.tableId === 'users_ledger_internal');
  assert.equal(ledgerOperation.data.consecutiveDays, 7);
  assert.equal(ledgerOperation.data.testnetBalance, 21);
  assert.ok(ledgerOperation.data.lastClaimAt);
});

test('claim rejects a future-dated prior streak timestamp without writing', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const session = expiredSession('future-streak-session');
  const calls = installMock({
    sessions: [session],
    ledger: {
      $id: 'ledger-row-future',
      userId: 'verified-miner-1',
      testnetBalance: 18,
      consecutiveDays: 6,
      lastClaimAt: new Date(Date.now() + 60 * 60 * 1000).toISOString()
    }
  });
  const res = await invoke();
  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.code, 'MINING_STREAK_VALIDATION_FAILED');
  assert.equal(calls.some(call => call.path.includes('/transactions')), false);
});

test('mining status returns authoritative balance, live accrual, and claimability', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const end = Date.now() - 30_000;
  const session = {
    $id: 'status-session-1',
    user_id: 'verified-miner-1',
    start_time: new Date(end - 24 * 60 * 60 * 1000).toISOString(),
    end_time: new Date(end).toISOString(),
    status: 'active',
    duration_hours: 24
  };
  const calls = installMock({
    sessions: [session],
    ledger: {
      $id: 'ledger-row-1',
      userId: 'verified-miner-1',
      testnetBalance: 2.5,
    }
  });
  const res = await invoke({ action: 'miningStatus' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.rewardLedgerReady, true);
  assert.equal(res.payload.confirmedBalance, 2.5);
  assert.equal(res.payload.claimableSession.id, 'status-session-1');
  assert.equal(res.payload.rewardClaimEnabled, true);
  assert.equal(res.payload.sessionStartEnabled, false);
  assert.equal(res.payload.rewardsEnabled, true);
  assert.equal(calls.some(call => call.method !== 'GET'), false);
});

test('mining status disables the reward display for an invalid ledger balance', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const end = Date.now() - 30_000;
  const session = {
    $id: 'invalid-balance-session',
    user_id: 'verified-miner-1',
    start_time: new Date(end - 24 * 60 * 60 * 1000).toISOString(),
    end_time: new Date(end).toISOString(),
    status: 'active',
    duration_hours: 24
  };
  const calls = installMock({
    sessions: [session],
    ledger: { $id: 'ledger-row-1', userId: 'verified-miner-1', testnetBalance: -1 }
  });
  const res = await invoke({ action: 'miningStatus' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.rewardLedgerReady, false);
  assert.equal(res.payload.rewardsEnabled, false);
  assert.equal(res.payload.confirmedBalance, 0);
  assert.equal(calls.some(call => call.method !== 'GET'), false);
});

test('reward-ledger dashboard preview receives exact-origin CORS preflight approval', async () => {
  const origin = 'https://feat-fundb-reward-ledger-ui.fundb-mining-website.pages.dev';
  const res = await invoke({}, origin, 'OPTIONS');
  assert.equal(res.statusCode, 204);
  assert.equal(res.headers['Access-Control-Allow-Origin'], origin);
  assert.equal(res.headers['Access-Control-Allow-Methods'], 'POST, OPTIONS');
});

test('current reward-ledger branch preview receives exact-origin CORS preflight approval', async () => {
  const origin = 'https://feat-fundb-reward-ledger-ui-l75q.fundb-mining-website.pages.dev';
  const res = await invoke({}, origin, 'OPTIONS');
  assert.equal(res.statusCode, 204);
  assert.equal(res.headers['Access-Control-Allow-Origin'], origin);
  assert.equal(res.headers['Access-Control-Allow-Methods'], 'POST, OPTIONS');
});

test('staging preview remains allowed when an explicit origin override is configured', async () => {
  process.env.FUNDB_ALLOWED_ORIGIN = 'https://another-approved.example';
  const stagingOrigin = 'https://feat-fundb-reward-ledger-ui-l75q.fundb-mining-website.pages.dev';
  const stagingRes = await invoke({}, stagingOrigin, 'OPTIONS');
  assert.equal(stagingRes.statusCode, 204);
  assert.equal(stagingRes.headers['Access-Control-Allow-Origin'], stagingOrigin);

  const unrelatedOrigin = 'https://untrusted.example';
  const unrelatedRes = await invoke({}, unrelatedOrigin, 'OPTIONS');
  assert.equal(unrelatedRes.statusCode, 403);
  assert.equal(unrelatedRes.headers['Access-Control-Allow-Origin'], undefined);
});

test('weekly withdrawal request rejects malformed BNB addresses before reading or writing balances', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const calls = installMock({
    ledger: { $id: 'ledger-withdrawal', userId: 'verified-miner-1', testnetBalance: 25, consecutiveDays: 7, lastClaimAt: new Date(Date.now() - 1000).toISOString() }
  });
  const res = await invoke({ action: 'weeklyWithdrawalRequest', destinationAddress: '0x1234', amount: 21 }, 'https://another-approved.example');
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.code, 'INVALID_BNB_ADDRESS');
  assert.equal(calls.some(call => call.path.includes('/transactions')), false);
});

test('weekly withdrawal request atomically reserves balance, resets streak, and writes request plus audit', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const calls = installMock({
    ledger: {
      $id: 'ledger-withdrawal',
      userId: 'verified-miner-1',
      testnetBalance: 25,
      consecutiveDays: 7,
      lastClaimAt: new Date(Date.now() - 1000).toISOString()
    }
  });
  const res = await invoke({
    action: 'weeklyWithdrawalRequest',
    destinationAddress: '0x1234567890123456789012345678901234567890',
    amount: 21
  }, 'https://another-approved.example');
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.requestCreated, true);
  assert.equal(res.payload.status, 'pending');
  assert.equal(res.payload.reservedBalance, 4);
  const operationsCall = calls.find(call => call.path.endsWith('/transactions/tx-claim-test/operations'));
  assert.ok(operationsCall);
  assert.equal(operationsCall.body.operations.length, 3);
  const [ledgerOperation, withdrawalOperation, auditOperation] = operationsCall.body.operations;
  assert.equal(ledgerOperation.action, 'update');
  assert.equal(ledgerOperation.data.testnetBalance, 4);
  assert.equal(ledgerOperation.data.consecutiveDays, 0);
  assert.equal(withdrawalOperation.action, 'create');
  assert.equal(withdrawalOperation.tableId, 'withdrawal_internal');
  assert.equal(withdrawalOperation.data.status, 'pending');
  assert.equal(withdrawalOperation.data.amount, 21);
  assert.equal(withdrawalOperation.data.destinationAddress, '0x1234567890123456789012345678901234567890');
  assert.equal(auditOperation.action, 'create');
  assert.equal(auditOperation.data.eventType, 'TESTNET_WITHDRAWAL');
  assert.equal(calls.some(call => call.method === 'PATCH' && call.body && call.body.commit), true);
});

test('weekly withdrawal request fails closed when withdrawal table schema is incompatible', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const calls = installMock({
    ledger: {
      $id: 'ledger-withdrawal',
      userId: 'verified-miner-1',
      testnetBalance: 25,
      consecutiveDays: 7,
      lastClaimAt: new Date(Date.now() - 1000).toISOString()
    },
    withdrawalSchemaValid: false
  });
  const res = await invoke({
    action: 'weeklyWithdrawalRequest',
    destinationAddress: '0x1234567890123456789012345678901234567890',
    amount: 21
  }, 'https://another-approved.example');
  assert.equal(res.statusCode, 503);
  assert.equal(res.payload.code, 'WITHDRAWAL_SCHEMA_MISMATCH');
  assert.equal(calls.some(call => call.path.includes('/transactions')), false);
});

test('weekly withdrawal request blocks an existing pending request', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  const calls = installMock({
    ledger: {
      $id: 'ledger-withdrawal',
      userId: 'verified-miner-1',
      testnetBalance: 25,
      consecutiveDays: 7,
      lastClaimAt: new Date(Date.now() - 1000).toISOString()
    },
    withdrawalRows: [{ $id: 'pending-request', userId: 'verified-miner-1', status: 'pending', $createdAt: new Date().toISOString() }]
  });
  const res = await invoke({
    action: 'weeklyWithdrawalRequest',
    destinationAddress: '0x1234567890123456789012345678901234567890',
    amount: 21
  }, 'https://another-approved.example');
  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.code, 'WITHDRAWAL_ALREADY_PENDING');
  assert.equal(calls.some(call => call.path.includes('/transactions')), false);
});

test('admin rejection atomically refunds a pending weekly withdrawal and audits the refund', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  process.env.FUNDB_ADMIN_USER_IDS = 'verified-miner-1';
  const calls = installMock({
    ledger: {
      $id: 'ledger-withdrawal',
      userId: 'verified-miner-1',
      testnetBalance: 4,
      consecutiveDays: 0
    },
    withdrawalRequest: {
      $id: 'withdrawal-request-1',
      userId: 'verified-miner-1',
      amount: 21,
      status: 'pending'
    }
  });
  const res = await invoke({
    action: 'reviewWeeklyWithdrawal',
    requestId: 'withdrawal-request-1',
    decision: 'reject',
    rejectionReason: 'Unable to verify the destination.'
  }, 'https://another-approved.example');
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.status, 'rejected');
  assert.equal(res.payload.refundedAmount, 21);
  assert.equal(res.payload.confirmedBalance, 25);
  const operationsCall = calls.find(call => call.path.endsWith('/transactions/tx-claim-test/operations'));
  assert.ok(operationsCall);
  assert.equal(operationsCall.body.operations.length, 3);
  assert.equal(operationsCall.body.operations[0].data.testnetBalance, 25);
  assert.deepEqual(operationsCall.body.operations[1].data, { status: 'rejected' });
  assert.equal(operationsCall.body.operations[2].data.eventType, 'WITHDRAWAL_REFUND');
});

test('non-admin cannot review a weekly withdrawal', async () => {
  process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
  process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
  process.env.FUNDB_DATABASE_ID = 'fundB_database';
  process.env.FUNDB_ADMIN_USER_IDS = 'another-admin';
  const calls = installMock();
  const res = await invoke({
    action: 'reviewWeeklyWithdrawal',
    requestId: 'withdrawal-request-1',
    decision: 'reject',
    rejectionReason: 'Test reason'
  }, 'https://another-approved.example');
  assert.equal(res.statusCode, 403);
  assert.equal(res.payload.code, 'ADMIN_ONLY');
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
