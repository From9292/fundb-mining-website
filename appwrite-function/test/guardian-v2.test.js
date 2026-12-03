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
test('requires an authenticated existing FundB session', async () => {
  const calls = mockAccountRequest();
  const res = await invoke({ action: 'guardianSentenceWord' }, { auth: false });
  assert.equal(res.statusCode, 401);
  assert.equal(res.payload.code, 'AUTH_REQUIRED');
  assert.equal(calls.length, 0);
});
test('uses the Appwrite runtime API key when no API-key request header is forwarded', async () => {
  process.env.APPWRITE_FUNCTION_API_KEY = 'runtime-function-key';
  const calls = mockAccountRequest();
  const res = await invoke({ action: 'guardianSentenceWord' }, { keyHeader: false });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.ok, true);
  assert.equal(calls.filter(call => call.path.includes('/tablesdb/')).length, 1);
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
test('creates an authenticated short-lived Realtime voice token without exposing the server API key', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  const calls = mockProvider([{ value: 'ek_guardian_test_secret', expires_at: 1900000000, session: { type: 'realtime' } }]);
  const res = await invoke({ action: 'guardianVoiceToken', country: 'NG', language: 'en' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.ok, true);
  assert.equal(res.payload.clientSecret, 'ek_guardian_test_secret');
  assert.equal(res.payload.expiresAt, 1900000000);
  assert.equal(res.payload.apiKey, undefined);
  const voiceCall = calls.find(call => call.url === 'https://api.openai.com/v1/realtime/client_secrets');
  assert.ok(voiceCall);
  assert.equal(voiceCall.body.expires_after.seconds, 600);
  assert.equal(voiceCall.body.session.type, 'realtime');
  assert.equal(voiceCall.body.session.model, 'gpt-realtime-2.1');
  assert.equal(voiceCall.body.session.audio.output.voice, 'marin');
  assert.equal(voiceCall.body.session.audio.input.transcription.language, 'en');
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
test('uses server-persisted per-user history to avoid repeats across browsers', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  const oldQuestion = 'When did Nigeria gain independence?';
  const normalized = oldQuestion.toLowerCase().normalize('NFKD')
    .replace(/[\\u0300-\\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\\s+/g, ' ').trim();
  const historyId = crypto.createHash('sha256')
    .update('fundb-guardian-question:existing-fundb-user:NG:' + normalized, 'utf8')
    .digest('hex').slice(0, 36);
  const oldRow = {
    recordType: 'question-history', userId: 'existing-fundb-user',
    challengeId: crypto.randomUUID(), challengeType: 'current-affairs-history',
    payload: 'previously-recorded', expiresAt: new Date(Date.now() + 86400000).toISOString(),
    createdAt: new Date().toISOString()
  };
  const fresh = JSON.stringify({
    question: 'Which Nigerian institution conducts federal elections?',
    answer: 'Independent National Electoral Commission (INEC)',
    explanation: 'INEC is responsible for organising federal elections in Nigeria.',
    topic: 'National institutions'
  });
  const calls = mockProvider([aiTextResponse(JSON.stringify({
    question: oldQuestion, answer: '1 October 1960',
    explanation: 'Nigeria became independent on 1 October 1960.', topic: 'National history'
  })), aiTextResponse(fresh)]);
  mockRows.set(historyId, oldRow);
  const res = await invoke({ action: 'guardianQuestion', country: 'NG', taskIndex: 6, recentQuestions: [] });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.question, 'Which Nigerian institution conducts federal elections?');
  assert.equal(calls.filter(call => call.url === 'https://api.openai.com/v1/responses').length, 2);
  assert.equal([...mockRows.values()].filter(row => row.recordType === 'question-history').length, 2);
  delete process.env.OPENAI_API_KEY;
});
test('rejects a repeated country question and requests a different sourced question', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  const repeated = JSON.stringify({
    question: 'When did Nigeria gain independence?',
    answer: '1 October 1960',
    explanation: 'Nigeria became independent on 1 October 1960.',
    topic: 'National history'
  });
  const fresh = JSON.stringify({
    question: 'Which Nigerian institution conducts federal elections?',
    answer: 'Independent National Electoral Commission (INEC)',
    explanation: 'INEC is responsible for organising federal elections in Nigeria.',
    topic: 'National institutions'
  });
  const calls = mockProvider([aiTextResponse(repeated), aiTextResponse(fresh)]);
  const res = await invoke({
    action: 'guardianQuestion', country: 'NG', taskIndex: 5,
    recentQuestions: ['When did Nigeria gain independence?']
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.question, 'Which Nigerian institution conducts federal elections?');
  assert.equal(calls.filter(call => call.url === 'https://api.openai.com/v1/responses').length, 2);
  delete process.env.OPENAI_API_KEY;
});
test('creates a country-specific AI question with a reliable cited source', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  const response = aiTextResponse(JSON.stringify({
    question: 'When did Nigeria gain independence?',
    answer: '1 October 1960',
    explanation: 'Nigeria became independent on 1 October 1960.',
    topic: 'National history'
  }));
  mockProvider([response]);
  const res = await invoke({ action: 'guardianQuestion', country: 'NG', taskIndex: 4, recentQuestions: [] });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.mode, 'ai-country-quiz');
  assert.match(res.payload.question, /Nigeria/);
  assert.equal(res.payload.sources[0].url, 'https://statehouse.gov.ng/people/');
  assert.equal(res.payload.referenceAnswer, undefined);
  assert.equal([...mockRows.values()].filter(row => row.recordType === 'challenge').length, 1);
  delete process.env.OPENAI_API_KEY;
});
test('falls back safely to a country-specific history question when OpenAI quota is exhausted', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  mockProvider([
    { __httpStatus: 429, error: { code: 'insufficient_quota', type: 'insufficient_quota' } },
    { __httpStatus: 429, error: { code: 'insufficient_quota', type: 'insufficient_quota' } }
  ]);
  const question = await invoke({ action: 'guardianQuestion', country: 'NG', taskIndex: 11 });
  assert.equal(question.statusCode, 200);
  assert.equal(question.payload.mode, 'country-history-fallback');
  assert.match(question.payload.question, /Nigeria/);
  assert.match(question.payload.question, /what year/i);
  assert.match(question.payload.notice, /not a live current-affairs question/i);
  const answer = await invoke({
    action: 'guardianAnswer',
    challengeToken: question.payload.challengeToken,
    answer: 'Nigeria gained independence in 1960.'
  });
  assert.equal(answer.statusCode, 200);
  assert.equal(answer.payload.verified, true);
  assert.equal(answer.payload.mode, 'country-history-fallback');
  const secondQuestion = await invoke({ action: 'guardianQuestion', country: 'NG', taskIndex: 12 });
  assert.equal(secondQuestion.statusCode, 200);
  assert.match(secondQuestion.payload.question, /on what date/i);
  const secondAnswer = await invoke({
    action: 'guardianAnswer',
    challengeToken: secondQuestion.payload.challengeToken,
    answer: '1 October 1960'
  });
  assert.equal(secondAnswer.statusCode, 200);
  assert.equal(secondAnswer.payload.verified, true);
  delete process.env.OPENAI_API_KEY;
});
test('keeps every country usable with a disclosed free offline country-selection check when quota is exhausted', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  mockProvider([{ __httpStatus: 429, error: { code: 'insufficient_quota', type: 'insufficient_quota' } }]);
  const question = await invoke({ action: 'guardianQuestion', country: 'NO', taskIndex: 12 });
  assert.equal(question.statusCode, 200);
  assert.equal(question.payload.mode, 'country-selection-fallback');
  assert.equal(question.payload.topic, 'Country selection backup');
  assert.match(question.payload.notice, /not a current-affairs or identity check/i);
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
test('AI answer checking accepts a correct equivalent answer and redeems the challenge once', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  mockProvider([
    aiTextResponse(JSON.stringify({
      question: 'When did Nigeria gain independence?',
      answer: '1 October 1960',
      explanation: 'Nigeria became independent on 1 October 1960.',
      topic: 'National history'
    })),
    aiTextResponse(JSON.stringify({
      verified: true,
      findings: 'Correct. Your answer gives the right independence date.',
      correction: 'Nigeria gained independence on 1 October 1960.'
    }))
  ]);
  const question = await invoke({ action: 'guardianQuestion', country: 'NG', taskIndex: 9 });
  assert.equal(question.statusCode, 200);
  const answer = await invoke({
    action: 'guardianAnswer',
    challengeToken: question.payload.challengeToken,
    answer: 'Nigeria became independent on October 1st, 1960.'
  });
  assert.equal(answer.statusCode, 200);
  assert.equal(answer.payload.verified, true);
  assert.equal(answer.payload.mode, 'ai-country-quiz');
  assert.equal(answer.payload.sources[0].url, 'https://statehouse.gov.ng/people/');
  const replay = await invoke({
    action: 'guardianAnswer',
    challengeToken: question.payload.challengeToken,
    answer: 'Nigeria became independent on October 1st, 1960.'
  });
  assert.equal(replay.statusCode, 409);
});
test('preserves an AI-issued country challenge when answer-grading quota is exhausted', async () => {
  process.env.OPENAI_API_KEY = 'test-only-placeholder';
  mockProvider([
    aiTextResponse(JSON.stringify({
      question: 'When did Nigeria gain independence?',
      answer: '1 October 1960',
      explanation: 'Nigeria became independent on 1 October 1960.',
      topic: 'National history'
    })),
    { __httpStatus: 429, error: { code: 'insufficient_quota', type: 'insufficient_quota' } }
  ]);
  const question = await invoke({ action: 'guardianQuestion', country: 'NG', taskIndex: 21 });
  assert.equal(question.statusCode, 200);
  const answer = await invoke({
    action: 'guardianAnswer',
    challengeToken: question.payload.challengeToken,
    answer: 'Nigeria became independent on October 1st, 1960.'
  });
  assert.equal(answer.statusCode, 200);
  assert.equal(answer.payload.mode, 'country-answer-basic-fallback');
  assert.equal(answer.payload.verified, true);
  assert.match(answer.payload.notice, /not AI grading/i);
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
  assert.match(res.payload.message, /not configured on the server/i);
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
