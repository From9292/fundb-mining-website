'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');

const originalRequest = https.request;
const envNames = ['APPWRITE_FUNCTION_PROJECT_ID', 'APPWRITE_FUNCTION_API_ENDPOINT'];
const originalEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-withdrawal-ci-project';
process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';

function response() {
  return {
    json(payload, statusCode, headers) { this.payload = payload; this.statusCode = statusCode; this.headers = headers; return payload; },
    text(payload, statusCode, headers) { this.payload = payload; this.statusCode = statusCode; this.headers = headers; return payload; }
  };
}

function mockAppwrite() {
  const calls = [];
  https.request = (url, options, callback) => {
    const req = new EventEmitter();
    let body = '';
    req.write = chunk => { body += chunk; };
    req.destroy = error => req.emit('error', error);
    req.end = () => {
      const parsed = new URL(url);
      let result = {};
      calls.push({ path: parsed.pathname, method: options.method, body: body ? JSON.parse(body) : null });
      if (parsed.pathname === '/v1/account') {
        result = { $id: 'verified-user-1' };
      } else if (parsed.pathname === '/v1/tablesdb/transactions' && options.method === 'POST') {
        result = { $id: 'withdrawal-test-tx' };
      } else if (parsed.pathname.includes('/tables/withdrawal_requests/rows')) {
        result = { rows: [], total: 0 };
      } else if (parsed.pathname.includes('/tables/fundBusers_ledger/rows')) {
        result = { rows: [{
          $id: 'ledger-row-1', userId: 'staging:verified-user-1',
          balanceUnits: '100000000000000000000',
          balanceMigrationStatus: 'VERIFIED',
          reservedWithdrawalUnits: '0',
          consecutiveDays: 7,
          lastClaimAt: new Date(Date.now() - 60_000).toISOString(),
          externalBscAddress: '0x1111111111111111111111111111111111111111'
        }], total: 1 };
      } else if (parsed.pathname.includes('/tables/fundb_withdrawal_treasury/rows')) {
        result = { rows: [{
          $id: 'FUNDB_WITHDRAWAL_TREASURY',
          controlKey: 'FUNDB_WITHDRAWAL_TREASURY',
          featureEnabled: false,
          allocationUnits: '0', paidUnits: '0', reservedUnits: '0',
          dailyCapUnits: '0', dailyPaidUnits: '0', dailyReservedUnits: '0',
          weeklyCapUnits: '0', weeklyPaidUnits: '0', weeklyReservedUnits: '0'
        }], total: 1 };
      }
      const res = new EventEmitter();
      res.statusCode = 200;
      res.setEncoding = () => {};
      queueMicrotask(() => {
        callback(res);
        res.emit('data', JSON.stringify(result));
        res.emit('end');
      });
    };
    return req;
  };
  return calls;
}

test('authenticated withdrawal request stays disabled and never writes or broadcasts while treasury is closed', async () => {
  const calls = mockAppwrite();
  delete require.cache[require.resolve('../index.js')];
  const handler = require('../index.js');
  const res = response();
  await handler({
    req: {
      method: 'POST',
      headers: {
        origin: 'https://fundb-gas-sponsored-withdrawals-staging.fundb-mining-website.pages.dev',
        'x-appwrite-user-jwt': 'test-user-jwt',
        'x-appwrite-key': 'test-function-key'
      },
      bodyJson: {
        action: 'withdrawalRequest',
        amount: '21',
        idempotencyKey: 'fundb-withdrawal-request-test-001',
        userId: 'attacker-controlled-user',
        destinationAddress: '0x2222222222222222222222222222222222222222',
        chainId: 1,
        tokenContract: '0x0000000000000000000000000000000000000000'
      }
    },
    res,
    log() {},
    error() {}
  });

  assert.equal(res.statusCode, 503);
  assert.equal(res.payload.ok, false);
  assert.equal(res.payload.code, 'WITHDRAWALS_NOT_ENABLED');
  assert.equal(res.payload.message, 'FundB withdrawals are not enabled yet. Your mining balance is unchanged.');
  assert.ok(calls.some(call => call.path === '/v1/account'));
  assert.ok(calls.some(call => call.path.includes('/tables/fundBusers_ledger/rows')));
  assert.ok(calls.some(call => call.path.includes('/tables/fundb_withdrawal_treasury/rows')));
  assert.ok(calls.some(call => call.path.endsWith('/tablesdb/transactions/withdrawal-test-tx') && call.body?.rollback === true));
  assert.equal(calls.some(call => call.path.includes('/tables/withdrawal_requests/rows') && call.method === 'POST'), false);
  assert.equal(calls.some(call => call.path.includes('/tables/') && call.method === 'PATCH'), false);
  assert.equal(calls.some(call => /broadcast|sendRawTransaction/i.test(call.path)), false);
});

test.after(() => {
  https.request = originalRequest;
  for (const name of envNames) {
    const value = originalEnv[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});
