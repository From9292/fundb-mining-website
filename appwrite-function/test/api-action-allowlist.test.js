const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');

const originalRequest = https.request;
const envNames = ['APPWRITE_FUNCTION_PROJECT_ID', 'APPWRITE_FUNCTION_API_ENDPOINT', 'OPENAI_API_KEY', 'FUNDB_OPENAI_API_KEY'];
const originalEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
process.env.APPWRITE_FUNCTION_PROJECT_ID = 'fundb-ci-test-project';
process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';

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

function installAccountMock() {
  const calls = [];
  https.request = (url, options, callback) => {
    const request = new EventEmitter();
    request.write = () => {};
    request.destroy = error => request.emit('error', error);
    request.end = () => {
      calls.push({ path: new URL(url).pathname, method: options.method });
      const response = new EventEmitter();
      response.statusCode = 200;
      response.setEncoding = () => {};
      queueMicrotask(() => {
        callback(response);
        response.emit('data', JSON.stringify({ $id: 'verified-user-allowlist-test' }));
        response.emit('end');
      });
    };
    return request;
  };
  return calls;
}

function loadHandler() {
  delete require.cache[require.resolve('../index.js')];
  return require('../index.js');
}

async function invoke(bodyJson, requestOrigin = 'https://fundb-production-hardening.fundb-mining-website.pages.dev') {
  const res = makeResponse();
  await loadHandler()({
    req: {
      method: 'POST',
      headers: {
        origin: requestOrigin,
        'x-appwrite-user-jwt': 'test-jwt',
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

test('rejects unknown and non-string API actions before any profile or ledger operation', async () => {
  for (const action of ['withdraw', 'transfer', 'approveMission', 'adminOverride', { name: 'profileSync' }]) {
    const calls = installAccountMock();
    const res = await invoke({ action, userId: 'attacker', points: 999999, balance: 999999 });
    assert.equal(res.statusCode, 400);
    assert.equal(res.payload.code, 'UNSUPPORTED_ACTION');
    assert.equal(res.headers['Cache-Control'], 'no-store, private');
    assert.equal(res.headers['Pragma'], 'no-cache');
    assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
    assert.deepEqual(calls.map(call => call.path), ['/v1/account']);
  }
});

test('rejects an untrusted browser origin before authenticating or accessing Appwrite data', async () => {
  const calls = installAccountMock();
  const res = await invoke({ action: 'transactionHistory' }, 'https://attacker.example');
  assert.equal(res.statusCode, 403);
  assert.equal(res.payload.ok, false);
  assert.equal(res.headers['Cache-Control'], 'no-store, private');
  assert.equal(res.headers['Pragma'], 'no-cache');
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(calls.length, 0);
});


test('Guardian live fact-check fails closed when its server-side OpenAI key is not configured', async () => {
  delete process.env.OPENAI_API_KEY;
  delete process.env.FUNDB_OPENAI_API_KEY;
  const calls = installAccountMock();
  const res = await invoke({ action: 'guardianFactCheck', claim: 'A sufficiently long current affairs claim to verify.', country: 'NG' });
  assert.equal(res.statusCode, 503);
  assert.equal(res.payload.code, 'GUARDIAN_AI_NOT_CONFIGURED');
  assert.equal(res.payload.verified, undefined);
  assert.deepEqual(calls.map(call => call.path), ['/v1/account']);
});

test('Guardian live fact-check validates claims and country before calling an external provider', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  const calls = installAccountMock();
  const res = await invoke({ action: 'guardianFactCheck', claim: 'short', country: 'Nigeria' });
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.code, 'INVALID_GUARDIAN_CLAIM');
  assert.deepEqual(calls.map(call => call.path), ['/v1/account']);
});


test('Guardian Realtime voice token fails closed when its server-side OpenAI key is not configured', async () => {
  delete process.env.OPENAI_API_KEY;
  delete process.env.FUNDB_OPENAI_API_KEY;
  const calls = installAccountMock();
  const res = await invoke({ action: 'guardianVoiceToken' });
  assert.equal(res.statusCode, 503);
  assert.equal(res.payload.code, 'GUARDIAN_VOICE_NOT_CONFIGURED');
  assert.equal(res.payload.clientSecret, undefined);
  assert.deepEqual(calls.map(call => call.path), ['/v1/account']);
});


function installGuardianProviderMock(providerResponse, captured = []) {
  https.request = (url, options, callback) => {
    const request = new EventEmitter();
    let rawBody = '';
    request.write = chunk => { rawBody += chunk.toString(); };
    request.destroy = error => request.emit('error', error);
    request.end = () => {
      const target = new URL(url);
      const isAccount = target.pathname === '/v1/account';
      const responseBody = isAccount
        ? { $id: 'verified-user-guardian-test' }
        : providerResponse;
      captured.push({
        url: target.toString(),
        method: options.method,
        headers: options.headers,
        body: rawBody ? JSON.parse(rawBody) : null
      });
      const response = new EventEmitter();
      response.statusCode = 200;
      response.setEncoding = () => {};
      queueMicrotask(() => {
        callback(response);
        response.emit('data', JSON.stringify(responseBody));
        response.emit('end');
      });
    };
    return request;
  };
  return captured;
}

test('Guardian fact-check requires live web search and returns only HTTPS source citations', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  delete process.env.FUNDB_OPENAI_API_KEY;
  const calls = installGuardianProviderMock({
    output: [{
      type: 'message',
      content: [{
        type: 'output_text',
        text: 'VERDICT: supported\\nFINDINGS: Two reports support the submitted event.\\nLIMITATIONS: Details may change.',
        annotations: [{
          type: 'url_citation',
          title: 'Trusted source',
          url: 'https://example.org/current-affairs'
        }, {
          type: 'url_citation',
          title: 'Rejected unsafe source',
          url: 'javascript:alert(1)'
        }]
      }]
    }]
  });
  const res = await invoke({
    action: 'guardianFactCheck',
    claim: 'A sufficiently detailed current-affairs claim to verify.',
    country: 'NG'
  });
  const providerCall = calls.find(call => call.url === 'https://api.openai.com/v1/responses');
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.verdict, 'supported');
  assert.equal(res.payload.verified, true);
  assert.deepEqual(res.payload.sources, [{
    title: 'Trusted source',
    url: 'https://example.org/current-affairs'
  }]);
  assert.equal(providerCall.body.tool_choice, 'required');
  assert.equal(providerCall.body.store, false);
  assert.equal(providerCall.body.tools[0].type, 'web_search');
  assert.equal(providerCall.body.tools[0].external_web_access, true);
  assert.equal(providerCall.body.tools[0].user_location.country, 'NG');
  assert.equal(JSON.stringify(res.payload).includes('test-only-placeholder'), false);
});


test('Guardian Cloudflare branch preview origin is trusted for authenticated live checks', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  const origin = 'https://fundb-guardian-live-verifica.fundb-mining-website.pages.dev';
  const calls = installGuardianProviderMock({
    output: [{
      type: 'message',
      content: [{
        type: 'output_text',
        text: 'VERDICT: supported\\nFINDINGS: Current reporting supports the claim.\\nLIMITATIONS: AI-assisted source review.',
        annotations: [{
          type: 'url_citation',
          title: 'Current source',
          url: 'https://example.org/current-affairs'
        }]
      }]
    }]
  });
  const res = await invoke({
    action: 'guardianFactCheck',
    claim: 'A sufficiently detailed current-affairs claim to verify.',
    country: 'NG'
  }, origin);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Access-Control-Allow-Origin'], origin);
  assert.equal(res.payload.verified, true);
  assert.equal(calls.some(call => call.url === 'https://api.openai.com/v1/responses'), true);
});

test('Guardian fact-check with no source citations returns unverified, never a pass verdict', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  const calls = installGuardianProviderMock({
    output: [{
      type: 'message',
      content: [{
        type: 'output_text',
        text: 'VERDICT: supported\\nFINDINGS: The claim appears plausible.\\nLIMITATIONS: No sources.'
      }]
    }]
  });
  const res = await invoke({
    action: 'guardianFactCheck',
    claim: 'A sufficiently detailed current-affairs claim to verify.',
    country: 'NG'
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.verdict, 'unverified');
  assert.equal(res.payload.verified, false);
  assert.deepEqual(res.payload.sources, []);
  assert.equal(calls.some(call => call.url === 'https://api.openai.com/v1/responses'), true);
});


test('Guardian does not pass contradicted or mixed claims even when citations exist', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  for (const verdict of ['contradicted', 'mixed']) {
    const calls = installGuardianProviderMock({
      output: [{
        type: 'message',
        content: [{
          type: 'output_text',
          text: 'VERDICT: ' + verdict + '\\nFINDINGS: The evidence does not fully support the submitted claim.\\nLIMITATIONS: AI-assisted source review.',
          annotations: [{
            type: 'url_citation',
            title: 'Relevant source',
            url: 'https://example.org/current-affairs'
          }]
        }]
      }]
    });
    const res = await invoke({
      action: 'guardianFactCheck',
      claim: 'A sufficiently detailed current-affairs claim to verify.',
      country: 'NG'
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.verdict, verdict);
    assert.equal(res.payload.verified, false);
    assert.equal(calls.some(call => call.url === 'https://api.openai.com/v1/responses'), true);
  }
});

test('Guardian voice returns a short-lived client secret without exposing the permanent API key', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  delete process.env.FUNDB_OPENAI_API_KEY;
  const calls = installGuardianProviderMock({
    value: 'ek_test_ephemeral_secret',
    expires_at: 1893456000,
    session: { model: 'gpt-realtime-2.1-mini' }
  });
  const res = await invoke({ action: 'guardianVoiceToken' });
  const providerCall = calls.find(call => call.url === 'https://api.openai.com/v1/realtime/client_secrets');
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.clientSecret, 'ek_test_ephemeral_secret');
  assert.equal(res.payload.model, 'gpt-realtime-2.1-mini');
  assert.equal(res.payload.voice, 'marin');
  assert.equal(res.payload.expiresAt, 1893456000);
  assert.equal(JSON.stringify(res.payload).includes('test-only-placeholder'), false);
  assert.deepEqual(providerCall.body.expires_after, { anchor: 'created_at', seconds: 60 });
  assert.deepEqual(providerCall.body.session.output_modalities, ['audio']);
  assert.equal(providerCall.body.session.audio.output.voice, 'marin');
});

test.after(() => {
  https.request = originalRequest;
  for (const name of envNames) {
    const value = originalEnv[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});
