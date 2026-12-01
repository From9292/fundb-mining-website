'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');

const originalRequest = https.request;
const envNames = [
  'APPWRITE_FUNCTION_PROJECT_ID',
  'APPWRITE_FUNCTION_API_ENDPOINT',
  'OPENAI_API_KEY',
  'FUNDB_GUARDIAN_CHALLENGE_SECRET'
];
const originalEnv = Object.fromEntries(envNames.map(k => [k, process.env[k]]));
process.env.APPWRITE_FUNCTION_PROJECT_ID = 'guardian-v2-test-project';
process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
process.env.FUNDB_GUARDIAN_CHALLENGE_SECRET = 'guardian-test-secret-at-least-32-characters-long';
delete process.env.OPENAI_API_KEY;

function makeResponse() {
  return {
    statusCode: null, payload: null,
    json(value, status, headers) { this.payload = value; this.statusCode = status; this.headers = headers; return value; },
    text(value, status, headers) { this.payload = value; this.statusCode = status; this.headers = headers; return value; }
  };
}
function mockAccountRequest(calls = []) {
  https.request = (url, options, callback) => {
    const req = new EventEmitter();
    req.write = () => {};
    req.destroy = err => req.emit('error', err);
    req.end = () => {
      const target = new URL(url);
      calls.push({ path: target.pathname, method: options.method });
      const response = new EventEmitter();
      response.statusCode = 200;
      response.setEncoding = () => {};
      queueMicrotask(() => {
        callback(response);
        response.emit('data', JSON.stringify({ $id: 'existing-fundb-user' }));
        response.emit('end');
      });
    };
    return req;
  };
  return calls;
}
function handler() {
  delete require.cache[require.resolve('../guardian-v2/index.js')];
  return require('../guardian-v2/index.js');
}
async function invoke(bodyJson, opts = {}) {
  const res = makeResponse();
  await handler()({
    req: {
      method: opts.method || 'POST',
      headers: {
        origin: opts.origin === undefined ? 'https://fundb-production-hardening.fundb-mining-website.pages.dev' : opts.origin,
        ...(opts.auth === false ? {} : { 'x-appwrite-user-jwt': 'test-user-jwt', 'x-appwrite-key': 'test-function-key' })
      },
      bodyJson
    },
    res, log() {}, error() {}
  });
  return res;
}

test('rejects untrusted origins before contacting Appwrite', async () => {
  const calls = mockAccountRequest();
  const res = await invoke({ action: 'guardianSentenceWord' }, { origin: 'https://attacker.example' });
  assert.equal(res.statusCode, 403);
  assert.equal(res.payload.code, 'ORIGIN_NOT_ALLOWED');
  assert.equal(calls.length, 0);
});
test('requires an authenticated existing FundB session', async () => {
  const calls = mockAccountRequest();
  const res = await invoke({ action: 'guardianSentenceWord' }, { auth: false });
  assert.equal(res.statusCode, 401);
  assert.equal(res.payload.code, 'AUTH_REQUIRED');
  assert.equal(calls.length, 0);
});
test('creates a random sentence word only after verifying the existing user', async () => {
  const calls = mockAccountRequest();
  const res = await invoke({ action: 'guardianSentenceWord' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.ok, true);
  assert.equal(typeof res.payload.word, 'string');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/v1/account');
});
test('does not pretend AI question generation works without server-side OpenAI configuration', async () => {
  mockAccountRequest();
  const res = await invoke({ action: 'guardianQuestion', country: 'NG', taskIndex: 1 });
  assert.equal(res.statusCode, 503);
  assert.equal(res.payload.code, 'GUARDIAN_AI_NOT_CONFIGURED');
  assert.equal(res.payload.question, undefined);
});
test('rejects unsupported Guardian actions after authentication', async () => {
  mockAccountRequest();
  const res = await invoke({ action: 'profileSync', userId: 'other-user' });
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.code, 'UNSUPPORTED_GUARDIAN_ACTION');
});

test.after(() => {
  https.request = originalRequest;
  for (const name of envNames) {
    if (originalEnv[name] === undefined) delete process.env[name];
    else process.env[name] = originalEnv[name];
  }
});
