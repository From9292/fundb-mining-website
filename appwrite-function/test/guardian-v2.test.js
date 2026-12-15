'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const https = require('node:https');
const { EventEmitter } = require('node:events');

const originalRequest = https.request;
const originalGet = https.get;
const envNames = [
  'APPWRITE_FUNCTION_PROJECT_ID',
  'APPWRITE_FUNCTION_API_ENDPOINT',
  'APPWRITE_FUNCTION_API_KEY',
  'OPENAI_API_KEY',
  'FUNDB_GUARDIAN_CHALLENGE_SECRET',
  'FUNDB_GUARDIAN_DATABASE_ID',
  'FUNDB_GUARDIAN_TABLE_ID'
];
const originalEnv = Object.fromEntries(envNames.map(k => [k, process.env[k]]));
process.env.APPWRITE_FUNCTION_PROJECT_ID = 'guardian-v2-test-project';
process.env.APPWRITE_FUNCTION_API_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
process.env.APPWRITE_FUNCTION_API_KEY = 'test-function-key';
process.env.FUNDB_GUARDIAN_CHALLENGE_SECRET = 'guardian-test-secret-at-least-32-characters-long';
process.env.FUNDB_GUARDIAN_DATABASE_ID = 'guardian-test-db';
process.env.FUNDB_GUARDIAN_TABLE_ID = 'guardian-test-table';
let mockRows = new Map();
delete process.env.OPENAI_API_KEY;

function makeResponse() {
  return {
    statusCode: null, payload: null,
    json(value, status, headers) { this.payload = value; this.statusCode = status; this.headers = headers; return value; },
    text(value, status, headers) { this.payload = value; this.statusCode = status; this.headers = headers; return value; }
  };
}
function mockAccountRequest(calls = []) {
  mockRows = new Map();
  https.request = (url, options, callback) => {
    const req = new EventEmitter();
    let raw = '';
    req.write = chunk => { raw += chunk.toString(); };
    req.destroy = err => req.emit('error', err);
    req.end = () => {
      const target = new URL(url);
      calls.push({ path: target.pathname, method: options.method });
      let payload = { $id: 'existing-fundb-user' };
      let statusCode = 200;
      if (target.pathname.includes('/tablesdb/')) {
        const id = target.pathname.split('/').pop();
        if (options.method === 'POST') {
          const body = JSON.parse(raw);
          payload = { ...body.data, $id: body.rowId };
          if (mockRows.has(body.rowId)) statusCode = 409;
          else mockRows.set(body.rowId, payload);
        } else {
          payload = mockRows.get(id) || {};
          if (!mockRows.has(id)) statusCode = 404;
        }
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
    return req;
  };
  return calls;
}

function mockProvider(responses, calls = []) {
  mockRows = new Map();
  https.request = (url, options, callback) => {
    const req = new EventEmitter();
    let raw = '';
    req.write = chunk => { raw += chunk.toString(); };
    req.destroy = err => req.emit('error', err);
    req.end = () => {
      const target = new URL(url);
      let payload;
      let statusCode = 200;
      if (target.pathname === '/v1/account') {
        payload = { $id: 'existing-fundb-user' };
      } else if (target.pathname.includes('/tablesdb/')) {
        const id = target.pathname.split('/').pop();
        if (options.method === 'POST') {
          const body = JSON.parse(raw);
          payload = { ...body.data, $id: body.rowId };
          if (mockRows.has(body.rowId)) statusCode = 409;
          else mockRows.set(body.rowId, payload);
        } else {
          payload = mockRows.get(id) || {};
          if (!mockRows.has(id)) statusCode = 404;
        }
      } else {
        payload = responses.shift();
        if (payload && Number.isInteger(payload.__httpStatus)) { statusCode = payload.__httpStatus; delete payload.__httpStatus; }
      }
      calls.push({ url: target.toString(), body: raw ? JSON.parse(raw) : null });
      const response = new EventEmitter();
      response.statusCode = statusCode;
      response.setEncoding = () => {};
      queueMicrotask(() => {
        callback(response);
        response.emit('data', JSON.stringify(payload));
        response.emit('end');
      });
    };
    return req;
  };
  return calls;
}


function mockNewsFeed(xml = '<rss><channel><item><title>National Planning Commission announces new national programme</title><link>https://news.example.org/report</link><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate><source>BBC News</source></item></channel></rss>') {
  https.get = (url, options, callback) => {
    const req = new EventEmitter();
    req.destroy = err => req.emit('error', err);
    const response = new EventEmitter();
    response.statusCode = 200;
    response.setEncoding = () => {};
    queueMicrotask(() => {
      callback(response);
      response.emit('data', xml);
      response.emit('end');
    });
    return req;
  };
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
        ...(opts.auth === false ? {} : { 'x-appwrite-user-jwt': 'test-user-jwt', ...(opts.keyHeader === false ? {} : { 'x-appwrite-key': 'test-function-key' }) })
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
test('allows the canonical secure staging origin and returns its exact CORS origin', async () => {
  mockAccountRequest();
  const origin = 'https://fundb-secure-mining-staging.fundb-mining-website.pages.dev';
  const res = await invoke({ action: 'guardianSentenceWord' }, { origin });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.ok, true);
  assert.equal(res.headers['Access-Control-Allow-Origin'], origin);
});
test('requires an authenticated existing FundB session', async () => {
  const calls = mockAccountRequest();
  const res = await invoke({ action: 'guardianSentenceWord' }, { auth: false });
  assert.equal(res.statusCode, 401);
  assert.equal(res.payload.code, 'AUTH_REQUIRED');
  assert.equal(calls.length, 0);
});
test('does not treat the build-time API-key variable as a runtime key when the injected header is absent', async () => {
  process.env.APPWRITE_FUNCTION_API_KEY = 'build-time-only-test-value';
  const calls = mockAccountRequest();
  const res = await invoke({ action: 'guardianSentenceWord' }, { keyHeader: false });
  assert.equal(res.statusCode, 503);
  assert.equal(res.payload.code, 'GUARDIAN_SERVER_CONFIGURATION');
  assert.equal(calls.length, 0);
  delete process.env.APPWRITE_FUNCTION_API_KEY;
});
test('creates a random sentence word only after verifying the existing user', async () => {
  const calls = mockAccountRequest();
  const res = await invoke({ action: 'guardianSentenceWord' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.ok, true);
  assert.equal(typeof res.payload.word, 'string');
  assert.equal(calls.filter(call => call.path === '/v1/account').length, 1);
  assert.equal(calls.filter(call => call.path.includes('/tablesdb/')).length, 1);
});

test('issues a user-bound, expiring sentence challenge and rejects a mismatched word', async () => {
  mockAccountRequest();
  const issued = await invoke({ action: 'guardianSentenceWord' });
  assert.equal(issued.statusCode, 200);
  assert.equal(typeof issued.payload.sentenceChallengeToken, 'string');
  assert.match(issued.payload.sentenceChallengeToken, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  mockAccountRequest();
  const rejected = await invoke({
    action: 'guardianSentenceCheck',
    word: 'not-the-issued-word',
    sentence: 'This is a meaningful sentence.',
    sentenceChallengeToken: issued.payload.sentenceChallengeToken
  });
  assert.equal(rejected.statusCode, 400);
  assert.equal(rejected.payload.meaningful, undefined);
  delete process.env.OPENAI_API_KEY;
});

test('uses the reviewed country-history backup when the AI key is not configured', async () => {
  delete process.env.OPENAI_API_KEY;
  mockAccountRequest();
  const res = await invoke({ action: 'guardianQuestion', country: 'NG', taskIndex: 1 });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.mode, 'country-history-fallback');
  assert.equal(res.payload.ok, true);
  assert.match(res.payload.notice, /not a live current-affairs question/i);
});
test('keeps metered Realtime voice disabled in zero-cost mode', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  const res = await invoke({ action: 'guardianVoiceToken', country: 'NG', language: 'en' });
  assert.equal(res.statusCode, 503);
  assert.equal(res.payload.code, 'GUARDIAN_VOICE_NOT_CONFIGURED');
  assert.match(res.payload.message, /prevent paid API charges/i);
  assert.equal(res.payload.clientSecret, undefined);
  delete process.env.OPENAI_API_KEY;
});
test('requires a selected country before issuing a Realtime voice token', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  const calls = mockAccountRequest();
  const res = await invoke({ action: 'guardianVoiceToken' });
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.code, 'GUARDIAN_VOICE_COUNTRY_REQUIRED');
  assert.equal(calls.filter(call => call.path === '/v1/account').length, 1);
  delete process.env.OPENAI_API_KEY;
});

test('rejects unsupported Guardian actions after authentication', async () => {
  mockAccountRequest();
  const res = await invoke({ action: 'profileSync', userId: 'other-user' });
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.code, 'UNSUPPORTED_GUARDIAN_ACTION');
});


function aiTextResponse(text, url = 'https://statehouse.gov.ng/people/') {
  return { output: [{ type: 'message', content: [{ type: 'output_text', text,
    annotations: [{ type: 'url_citation', url, title: 'Official country source' }] }] }] };
}
test('uses a deterministic offline national-history challenge without requesting AI', async () => {
  delete process.env.OPENAI_API_KEY;
  const res = await invoke({ action: 'guardianQuestion', country: 'NG', taskIndex: 1 });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.mode, 'country-history-fallback');
  assert.match(res.payload.question, /Nigeria/);
  assert.match(res.payload.notice, /not a live current-affairs question/i);
});
test('keeps every country usable with a disclosed free offline country-selection check and no AI key', async () => {
  delete process.env.OPENAI_API_KEY;
  const question = await invoke({ action: 'guardianQuestion', country: 'NO', taskIndex: 12 });
  assert.equal(question.statusCode, 200);
  assert.equal(question.payload.mode, 'country-selection-fallback');
  assert.equal(question.payload.topic, 'Country selection backup');
  assert.match(question.payload.notice, /confirms only the selected country/i);
  const answer = await invoke({
    action: 'guardianAnswer',
    challengeToken: question.payload.challengeToken,
    answer: 'Norway'
  });
  assert.equal(answer.statusCode, 200);
  assert.equal(answer.payload.verified, true);
  assert.equal(answer.payload.mode, 'country-selection-fallback');
  delete process.env.OPENAI_API_KEY;
});
test('a failed sentence attempt can be corrected before the challenge is consumed', async () => {
  mockAccountRequest();
  const issued = await invoke({ action: 'guardianSentenceWord' });
  assert.equal(issued.statusCode, 200);
  const word = issued.payload.word;
  const first = await invoke({
    action: 'guardianSentenceCheck',
    word,
    sentence: word + ' people things.',
    sentenceChallengeToken: issued.payload.sentenceChallengeToken
  });
  assert.equal(first.statusCode, 200);
  assert.equal(first.payload.meaningful, false);
  const corrected = await invoke({
    action: 'guardianSentenceCheck',
    word,
    sentence: 'Our ' + word + ' works together to build trust.',
    sentenceChallengeToken: issued.payload.sentenceChallengeToken
  });
  assert.equal(corrected.statusCode, 200);
  assert.equal(corrected.payload.meaningful, true);
  const replay = await invoke({
    action: 'guardianSentenceCheck',
    word,
    sentence: 'Our ' + word + ' works together to build trust.',
    sentenceChallengeToken: issued.payload.sentenceChallengeToken
  });
  assert.equal(replay.statusCode, 409);
});
test('reports a clear server configuration error when live voice has no OpenAI key', async () => {
  delete process.env.OPENAI_API_KEY;
  mockAccountRequest();
  const res = await invoke({ action: 'guardianVoiceToken', country: 'NG', language: 'en' });
  assert.equal(res.statusCode, 503);
  assert.equal(res.payload.code, 'GUARDIAN_VOICE_NOT_CONFIGURED');
  assert.match(res.payload.message, /paused to prevent paid API charges/i);
});
test('rejects expired or tampered encrypted challenge tokens', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  mockAccountRequest();
  const res = await invoke({ action: 'guardianAnswer', challengeToken: 'tampered.token.value', answer: 'Answer' });
  assert.equal(res.statusCode, 502);
  assert.equal(res.payload.verified, undefined);
});

test.after(() => {
  https.request = originalRequest;
  https.get = originalGet;
  for (const name of envNames) {
    if (originalEnv[name] === undefined) delete process.env[name];
    else process.env[name] = originalEnv[name];
  }
});
