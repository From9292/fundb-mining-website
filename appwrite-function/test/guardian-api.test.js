const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');

const originalRequest = https.request;
const envNames = ['APPWRITE_FUNCTION_PROJECT_ID', 'APPWRITE_FUNCTION_API_ENDPOINT', 'OPENAI_API_KEY', 'FUNDB_OPENAI_API_KEY'];
const originalEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-guardian-staging-test';
process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
delete process.env.OPENAI_API_KEY;
delete process.env.FUNDB_OPENAI_API_KEY;

function response() {
  return {
    statusCode: 0,
    payload: null,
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

function installAccountMock() {
  const calls = [];
  https.request = (url, options, callback) => {
    const request = new EventEmitter();
    request.write = () => {};
    request.destroy = error => request.emit('error', error);
    request.end = () => {
      calls.push(new URL(url).pathname);
      const reply = new EventEmitter();
      reply.statusCode = 200;
      reply.setEncoding = () => {};
      queueMicrotask(() => {
        callback(reply);
        reply.emit('data', JSON.stringify({ $id: 'guardian-test-user' }));
        reply.emit('end');
      });
    };
    return request;
  };
  return calls;
}

function loadHandler() {
  delete require.cache[require.resolve('../guardian/index.js')];
  delete require.cache[require.resolve('../index.js')];
  return require('../guardian/index.js');
}

async function invoke(bodyJson, method = 'POST') {
  const res = response();
  await loadHandler()({
    req: {
      method,
      headers: {
        origin: 'https://fundb-guardian-live-verification.fundb-mining-website.pages.dev',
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

test('Guardian staging function rejects non-Guardian actions before any Appwrite request', async () => {
  const calls = installAccountMock();
  const res = await invoke({ action: 'profileSync', userId: 'attacker' });
  assert.equal(res.statusCode, 403);
  assert.equal(res.payload.code, 'GUARDIAN_ACTION_ONLY');
  assert.deepEqual(calls, []);
});

test('Guardian staging function authenticates Guardian actions and fails closed without OpenAI secret', async () => {
  const calls = installAccountMock();
  const res = await invoke({ action: 'guardianVoiceToken' });
  assert.equal(res.statusCode, 503);
  assert.equal(res.payload.code, 'GUARDIAN_VOICE_NOT_CONFIGURED');
  assert.deepEqual(calls, ['/v1/account']);
});

test('Guardian staging function rejects unsupported HTTP methods', async () => {
  const calls = installAccountMock();
  const res = await invoke({ action: 'guardianFactCheck' }, 'GET');
  assert.equal(res.statusCode, 405);
  assert.equal(res.payload.code, 'METHOD_NOT_ALLOWED');
  assert.deepEqual(calls, []);
});

test.after(() => {
  https.request = originalRequest;
  for (const name of envNames) {
    const value = originalEnv[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});
