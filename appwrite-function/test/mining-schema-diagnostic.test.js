'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');

const originalRequest = https.request;
const envNames = ['APPWRITE_FUNCTION_PROJECT_ID', 'APPWRITE_FUNCTION_API_ENDPOINT', 'FUNDB_DATABASE_ID', 'FUNBDATAID', 'FUNDB_SCHEMA_DIAGNOSTIC_OWNER_ID'];
const originalEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-schema-test-project';
process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
process.env.FUNDB_DATABASE_ID = 'fundB_database';
process.env.FUNDB_SCHEMA_DIAGNOSTIC_OWNER_ID = 'verified-schema-test-user';
delete process.env.FUNBDATAID;

const targets = [
  { id: 'fundBusers_ledger', name: 'fundBusers_ledger' },
  { id: 'fundBmining_audit_log', name: 'fundBmining_audit_log' },
  { id: 'withdrawal_requests', name: 'withdrawal_requests' },
  { id: 'mining_sessions', name: 'mining_sessions' }
];

function makeResponse() {
  return {
    statusCode: null,
    payload: null,
    headers: null,
    json(payload, status, headers) {
      this.payload = payload;
      this.statusCode = status;
      this.headers = headers;
      return payload;
    }
  };
}

function installAppwriteMock({ listStatus = 200, missing = [], schemaStatus = 200 } = {}) {
  const calls = [];
  https.request = (url, options, callback) => {
    const request = new EventEmitter();
    request.write = () => {};
    request.destroy = error => request.emit('error', error);
    request.end = () => {
      const parsed = new URL(url);
      const call = { path: parsed.pathname, search: parsed.search, method: options.method };
      calls.push(call);

      let statusCode = 200;
      let payload = {};
      if (parsed.pathname === '/v1/account') {
        payload = { $id: 'verified-schema-test-user' };
      } else if (parsed.pathname.endsWith('/tables')) {
        if (listStatus !== 200) {
          statusCode = listStatus;
          payload = { message: 'Permission denied', type: 'general_unauthorized_scope' };
        } else {
          const search = parsed.searchParams.get('search');
          const match = targets.find(item => item.id === search || item.name === search);
          payload = { tables: match && !missing.includes(match.id) ? [match] : [] };
        }
      } else if (/\/tables\/[^/]+\/columns$/.test(parsed.pathname)) {
        if (schemaStatus !== 200) {
          statusCode = schemaStatus;
          payload = { message: 'Schema access denied', type: 'general_unauthorized_scope' };
        } else {
          payload = { columns: [{ key: 'userId', type: 'string', required: true, size: 255 }] };
        }
      } else if (/\/tables\/[^/]+\/indexes$/.test(parsed.pathname)) {
        payload = { indexes: [{ key: 'userId_idx', type: 'key', status: 'available', columns: ['userId'], orders: ['ASC'] }] };
      } else if (/\/tables\/[^/]+$/.test(parsed.pathname)) {
        payload = { $id: parsed.pathname.split('/').pop(), name: parsed.pathname.split('/').pop(), rowSecurity: true };
      } else {
        statusCode = 500;
        payload = { message: 'Unexpected endpoint', type: 'unexpected_endpoint' };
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

async function invoke(bodyJson = { action: 'miningSchemaDiagnostic' }, headers = {}) {
  const res = makeResponse();
  const handler = require('../index.js');
  await handler({
    req: {
      method: 'POST',
      headers: {
        origin: 'https://fundb-production-hardening.fundb-mining-website.pages.dev',
        'x-appwrite-user-jwt': 'test-user-jwt',
        'x-appwrite-key': 'test-function-key',
        ...headers
      },
      bodyJson
    },
    res,
    log() {},
    error() {}
  });
  return res;
}

test('returns schema metadata for the four mining tables without reading rows', async () => {
  const calls = installAppwriteMock();
  delete require.cache[require.resolve('../index.js')];
  const res = await invoke();

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.ok, true);
  assert.equal(res.payload.readOnly, true);
  assert.equal(res.payload.databaseId, 'fundB_database');
  assert.equal(res.payload.diagnostics.length, 4);
  assert.ok(res.payload.diagnostics.every(item => item.status === 'ok'));
  assert.deepEqual(res.payload.diagnostics[0].columns[0], {
    key: 'userId', type: 'string', required: true, size: 255
  });
  assert.ok(calls.every(call => call.method === 'GET'));
  assert.ok(calls.every(call => !/\/rows(?:\/|$)/.test(call.path)));
});

test('reports missing tables without attempting schema reads', async () => {
  const calls = installAppwriteMock({ missing: ['fundBmining_audit_log'] });
  delete require.cache[require.resolve('../index.js')];
  const res = await invoke();

  assert.equal(res.statusCode, 200);
  const audit = res.payload.diagnostics.find(item => item.target === 'mining_audit_log');
  assert.equal(audit.status, 'not_found');
  assert.equal(calls.some(call => call.path.endsWith('/tables/fundBmining_audit_log')), false);
});

test('reports insufficient tables-read scope without exposing upstream details', async () => {
  installAppwriteMock({ listStatus: 403 });
  delete require.cache[require.resolve('../index.js')];
  const res = await invoke();

  assert.equal(res.statusCode, 200);
  assert.ok(res.payload.diagnostics.every(item => item.status === 'lookup_unavailable'));
  assert.equal(JSON.stringify(res.payload).includes('Permission denied'), false);
});

test('rejects a different authenticated user before any schema inspection', async () => {
  const calls = installAppwriteMock();
  process.env.FUNDB_SCHEMA_DIAGNOSTIC_OWNER_ID = 'another-owner';
  delete require.cache[require.resolve('../index.js')];
  const res = await invoke();

  assert.equal(res.statusCode, 403);
  assert.equal(res.payload.code, 'OWNER_ONLY_DIAGNOSTIC');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/v1/account');
  process.env.FUNDB_SCHEMA_DIAGNOSTIC_OWNER_ID = 'verified-schema-test-user';
});

test('requires a verified signed-in user before schema inspection', async () => {
  const calls = installAppwriteMock();
  delete require.cache[require.resolve('../index.js')];
  const res = await invoke({ action: 'miningSchemaDiagnostic' }, { 'x-appwrite-user-jwt': '' });

  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test.after(() => {
  https.request = originalRequest;
  for (const name of envNames) {
    const value = originalEnv[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});
