'use strict';

// Isolated Guardian v2 API. This function never imports or writes to FundB Rewards API.
const https = require('https');
const crypto = require('crypto');
const { URL } = require('url');

const PROJECT_ID = process.env.APPWRITE_FUNCTION_PROJECT_ID || '';
const API_ENDPOINT = (process.env.APPWRITE_FUNCTION_API_ENDPOINT || 'https://nyc.cloud.appwrite.io/v1').replace(/\/+$/, '');
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const MODEL = process.env.FUNDB_GUARDIAN_MODEL || 'gpt-6.2-astra';
const CHALLENGE_SECRET = process.env.FUNDB_GUARDIAN_CHALLENGE_SECRET || '';
const GUARDIAN_DATABASE_ID = process.env.FUNDB_GUARDIAN_DATABASE_ID || '';
const GUARDIAN_TABLE_ID = process.env.FUNDB_GUARDIAN_TABLE_ID || '';
const ALLOWED_ORIGINS = new Set([
  'https://fundb-production-hardening.fundb-mining-website.pages.dev',
  'https://fundb-guardian-v2-clean-rebu.fundb-mining-website.pages.dev'
]);
const WORDS = ['community', 'honesty', 'curiosity', 'respect', 'progress', 'resilience', 'discovery', 'kindness', 'responsibility', 'innovation', 'courage', 'patience', 'teamwork', 'integrity', 'opportunity', 'knowledge'];

function headers(origin) {
  const h = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Appwrite-User-JWT',
    'Cache-Control': 'no-store, private',
    'Pragma': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Vary': 'Origin'
  };
  if (ALLOWED_ORIGINS.has(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}
function reply(res, status, body, origin) { return res.json(body, status, headers(origin)); }
function readBody(req) {
  if (req.bodyJson && typeof req.bodyJson === 'object' && !Array.isArray(req.bodyJson)) return req.bodyJson;
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) return req.body;
  for (const raw of [req.body, req.bodyRaw]) {
    if (typeof raw === 'string' && raw.trim()) {
      try { const v = JSON.parse(raw); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch (_) {}
    }
  }
  return {};
}
function requestJson(url, method, requestHeaders, body, timeout = 25000) {
  const targetHost = new URL(url).hostname;
  const serviceName = targetHost === 'api.openai.com' ? 'OpenAI API' : targetHost === new URL(API_ENDPOINT).hostname ? 'Appwrite API' : 'connected service';
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = https.request(new URL(url), {
      method, headers: {
        ...requestHeaders,
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) } : {})
      }, timeout
    }, res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        let parsed = {};
        try { parsed = raw ? JSON.parse(raw) : {}; } catch (_) { return reject(new Error('Invalid response from a connected service.')); }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const err = new Error('A connected service rejected the request.');
          err.statusCode = res.statusCode;
          err.serviceStatus = res.statusCode;
          err.code = 'CONNECTED_SERVICE_REJECTED';
          err.serviceName = serviceName;
          // Preserve only non-secret provider diagnostics; never return raw provider bodies.
          const providerError = parsed && parsed.error && typeof parsed.error === 'object' ? parsed.error : {};
          err.providerCode = typeof providerError.code === 'string' ? providerError.code.slice(0, 120) : '';
          err.providerType = typeof providerError.type === 'string' ? providerError.type.slice(0, 120) : '';
          err.requestId = typeof (res.headers && res.headers['x-request-id']) === 'string' ? res.headers['x-request-id'].slice(0, 120) : '';
          return reject(err);
        }
        resolve(parsed);
      });
    });
    req.on('timeout', () => req.destroy(new Error('Connected service timed out.')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}
function secretKey() {
  // Prefer a dedicated challenge secret. If it is not supplied, derive a
  // separate domain-specific key from the server-only OpenAI secret.
  const rootSecret = Buffer.byteLength(CHALLENGE_SECRET, 'utf8') >= 32 ? CHALLENGE_SECRET : OPENAI_API_KEY;
  if (Buffer.byteLength(rootSecret, 'utf8') < 32) {
    const e = new Error('Guardian challenge encryption is not configured.');
    e.code = 'GUARDIAN_CHALLENGE_NOT_CONFIGURED';
    throw e;
  }
  return crypto.createHmac('sha256', rootSecret)
    .update('FundB Guardian v2 challenge-token encryption key', 'utf8')
    .digest();
}
function sealChallenge(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secretKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString('base64url')).join('.');
}
function openChallenge(token) {
  if (typeof token !== 'string' || token.length > 12000) throw new Error('Invalid challenge token.');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid challenge token.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey(), Buffer.from(parts[0], 'base64url'));
  decipher.setAuthTag(Buffer.from(parts[1], 'base64url'));
  const plain = Buffer.concat([decipher.update(Buffer.from(parts[2], 'base64url')), decipher.final()]);
  const value = JSON.parse(plain.toString('utf8'));
  if (!value || !Number.isFinite(value.expiresAt) || value.expiresAt < Date.now()) throw new Error('This Guardian challenge has expired. Request a new question.');
  return value;
}

function guardianDatabaseConfig(apiKey) {
  if (!GUARDIAN_DATABASE_ID || !GUARDIAN_TABLE_ID || !apiKey) {
    const e = new Error('Guardian challenge database is not configured.');
    e.code = 'GUARDIAN_DATABASE_NOT_CONFIGURED';
    throw e;
  }
  return {
    url: API_ENDPOINT + '/tablesdb/' + encodeURIComponent(GUARDIAN_DATABASE_ID) +
      '/tables/' + encodeURIComponent(GUARDIAN_TABLE_ID) + '/rows',
    headers: { 'X-Appwrite-Project': PROJECT_ID, 'X-Appwrite-Key': apiKey }
  };
}
async function saveGuardianChallenge(challenge, token, challengeType, apiKey) {
  const db = guardianDatabaseConfig(apiKey);
  await requestJson(db.url, 'POST', db.headers, {
    rowId: challenge.id,
    data: {
      recordType: 'challenge',
      userId: challenge.userId,
      challengeId: challenge.id,
      challengeType,
      payload: token,
      expiresAt: new Date(challenge.expiresAt).toISOString(),
      createdAt: new Date().toISOString()
    }
  });
}
async function claimGuardianChallenge(challenge, token, challengeType, userId, apiKey) {
  const db = guardianDatabaseConfig(apiKey);
  const row = await requestJson(db.url + '/' + encodeURIComponent(challenge.id), 'GET', db.headers);
  if (!row || row.recordType !== 'challenge' || row.userId !== userId ||
      row.challengeId !== challenge.id || row.challengeType !== challengeType ||
      row.payload !== token || Date.parse(row.expiresAt) <= Date.now() || row.usedAt) {
    const e = new Error('This Guardian challenge is expired, invalid, or already used.');
    e.statusCode = 409;
    throw e;
  }
  // Deterministic marker ID prevents concurrent/replayed redemptions. The unique
  // challengeId column receives a separate UUID so it cannot collide with the
  // challenge row's unique challengeId value.
  const markerId = crypto.createHash('sha256')
    .update('fundb-guardian-redemption:' + challenge.id, 'utf8')
    .digest('hex').slice(0, 36);
  try {
    await requestJson(db.url, 'POST', db.headers, {
      rowId: markerId,
      data: {
        recordType: 'redemption',
        userId,
        challengeId: crypto.randomUUID(),
        challengeType,
        payload: sealChallenge({ kind: 'redemption', challengeId: challenge.id, userId, expiresAt: challenge.expiresAt }),
        expiresAt: new Date(challenge.expiresAt).toISOString(),
        createdAt: new Date().toISOString()
      }
    });
  } catch (err) {
    if (err.statusCode === 409) {
      const e = new Error('This Guardian challenge has already been used. Request a new challenge.');
      e.statusCode = 409;
      throw e;
    }
    throw err;
  }
}

function extractOutputText(response) {
  for (const item of response.output || []) {
    if (item.type !== 'message') continue;
    for (const part of item.content || []) if (part.type === 'output_text' && typeof part.text === 'string') return part.text;
  }
  return '';
}
function extractSources(response) {
  const found = new Map();
  for (const item of response.output || []) for (const part of item.content || []) {
    for (const a of part.annotations || []) {
      if (a.type === 'url_citation' && typeof a.url === 'string' && a.url.length <= 1000 && /^https:\/\//i.test(a.url)) {
        found.set(a.url, { title: String(a.title || 'Source').slice(0, 180), url: a.url });
      }
    }
  }
  return [...found.values()].slice(0, 5);
}
async function openAi(input, useSearch) {
  if (!OPENAI_API_KEY) {
    const e = new Error('Guardian AI is not configured on its server.');
    e.code = 'GUARDIAN_AI_NOT_CONFIGURED';
    throw e;
  }
  const body = {
    model: MODEL,
    store: false,
    input,
    ...(useSearch ? { tools: [{ type: 'web_search' }], tool_choice: 'required' } : {})
  };
  return requestJson('https://api.openai.com/v1/responses', 'POST', {
    Authorization: 'Bearer ' + OPENAI_API_KEY
  }, body, 60000);
}
function parseJsonText(text) {
  const cleaned = String(text || '').trim().replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/i, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Guardian could not prepare a valid task.');
  return JSON.parse(cleaned.slice(start, end + 1));
}
function validCountry(value) { return typeof value === 'string' && /^[A-Z]{2}$/.test(value); }

async function createCurrentAffairsTask(body, userId) {
  const country = String(body.country || '').toUpperCase();
  const taskIndex = Number(body.taskIndex);
  if (!validCountry(country) || !Number.isInteger(taskIndex) || taskIndex < 1 || taskIndex > 300) {
    const e = new Error('Select a country and a valid task number from 1 to 300.');
    e.statusCode = 400; throw e;
  }
  secretKey(); // Fail before spending an AI request if encrypted challenge storage is not configured.
  const exclusions = Array.isArray(body.recentQuestions)
    ? body.recentQuestions.filter(x => typeof x === 'string').slice(-30).map(x => x.slice(0, 180))
    : [];
  const prompt = [
    'Create exactly one challenging but fair current-affairs verification question for a user-selected country.',
    'You MUST use live web search and base the question on a recent, verifiable event or development from the last 30 days.',
    'Use reputable, independent sources. Do not invent events, dates, names, figures, or citations.',
    'Return only JSON with keys: question, referenceAnswer, explanation, topic, publishedDate.',
    'The question must have one objectively checkable answer, be answerable in a short phrase or sentence, and must not reveal the answer.',
    'Country ISO-3166-1 alpha-2 code: ' + country + '. Task number in this 300-task sequence: ' + taskIndex + '.',
    'Avoid questions too similar to these recently used question texts: ' + JSON.stringify(exclusions)
  ].join('\n');
  const response = await openAi(prompt, true);
  const data = parseJsonText(extractOutputText(response));
  const sources = extractSources(response);
  if (typeof data.question !== 'string' || data.question.length < 18 || data.question.length > 500 ||
      typeof data.referenceAnswer !== 'string' || data.referenceAnswer.length < 2 ||
      typeof data.explanation !== 'string' || sources.length < 1) {
    throw new Error('Guardian could not find enough recent evidence to prepare a safe question.');
  }
  const challenge = {
    kind: 'current-affairs',
    id: crypto.randomUUID(),
    userId,
    country,
    taskIndex,
    question: data.question,
    referenceAnswer: data.referenceAnswer.slice(0, 700),
    explanation: data.explanation.slice(0, 1200),
    topic: String(data.topic || 'Current affairs').slice(0, 80),
    publishedDate: String(data.publishedDate || '').slice(0, 40),
    sources,
    expiresAt: Date.now() + 90 * 1000
  };
  const challengeToken = sealChallenge(challenge);
  await saveGuardianChallenge(challenge, challengeToken, 'current-affairs', body.__guardianApiKey);
  return {
    ok: true,
    challengeToken,
    challengeId: challenge.id,
    taskIndex,
    question: challenge.question,
    topic: challenge.topic,
    country,
    publishedDate: challenge.publishedDate,
    sources,
    expiresAt: challenge.expiresAt
  };
}
async function checkCurrentAffairs(body, userId) {
  const challenge = openChallenge(body.challengeToken);
  if (challenge.userId !== userId) { const e = new Error('This challenge belongs to a different signed-in FundB account.'); e.statusCode = 403; throw e; }
  if (challenge.kind !== 'current-affairs') { const e = new Error('Invalid current-affairs challenge.'); e.statusCode = 400; throw e; }
  const answer = typeof body.answer === 'string' ? body.answer.trim().slice(0, 1200) : '';
  if (answer.length < 1) { const e = new Error('Enter or speak your answer before submitting.'); e.statusCode = 400; throw e; }
  await claimGuardianChallenge(challenge, body.challengeToken, 'current-affairs', userId, body.__guardianApiKey);
  const prompt = [
    'Evaluate a user answer to a current-affairs question using live web search.',
    'Compare it with the hidden reference answer, but independently verify important facts with current reliable sources.',
    'Return only JSON keys verdict, findings, correction, limitations.',
    'verdict must be exactly supported, partially_correct, incorrect, or unverified.',
    'Only use supported when the answer materially matches the reference and current evidence supports it.',
    'If evidence is insufficient or sources conflict, use unverified. Never guess.',
    'Question: ' + challenge.question,
    'Reference answer: ' + challenge.referenceAnswer,
    'User answer: ' + answer,
    'Country context: ' + challenge.country
  ].join('\n');
  const response = await openAi(prompt, true);
  const result = parseJsonText(extractOutputText(response));
  const sources = extractSources(response);
  const allowed = new Set(['supported', 'partially_correct', 'incorrect', 'unverified']);
  const verdict = allowed.has(result.verdict) ? result.verdict : 'unverified';
  const finalVerdict = verdict === 'supported' && sources.length === 0 ? 'unverified' : verdict;
  const verified = finalVerdict === 'supported';
  return {
    ok: true,
    verified,
    verdict: finalVerdict,
    findings: String(result.findings || 'The answer could not be fully verified.').slice(0, 1600),
    correction: String(result.correction || '').slice(0, 900),
    limitations: String(result.limitations || '').slice(0, 900),
    sources,
    taskIndex: challenge.taskIndex,
    challengeId: challenge.id
  };
}
async function checkSentence(body, userId) {
  const challenge = openChallenge(body.sentenceChallengeToken);
  if (challenge.userId !== userId || challenge.kind !== 'sentence') { const e = new Error('This sentence challenge belongs to a different signed-in FundB account.'); e.statusCode = 403; throw e; }
  const word = typeof body.word === 'string' ? body.word.trim().toLowerCase() : '';
  if (word !== challenge.word) { const e = new Error('The sentence does not match the current Guardian word challenge.'); e.statusCode = 400; throw e; }
  const sentence = typeof body.sentence === 'string' ? body.sentence.trim().slice(0, 700) : '';
  if (!WORDS.includes(word) || sentence.length < 8 || sentence.length > 700 || !new RegExp('(^|[^a-z])' + word + '([^a-z]|$)', 'i').test(sentence)) {
    const e = new Error('Write a meaningful sentence that includes the exact challenge word.'); e.statusCode = 400; throw e;
  }
  await claimGuardianChallenge(challenge, body.sentenceChallengeToken, 'sentence', userId, body.__guardianApiKey);
  const response = await openAi([
    'Assess whether this sentence is meaningful, grammatical enough to understand, and uses the required word naturally.',
    'Return only JSON with keys: meaningful (boolean), feedback (string), reason (string).',
    'Do not judge the user identity, intelligence, education, or eligibility.',
    'Required word: ' + word,
    'Sentence: ' + sentence
  ].join('\n'), false);
  const result = parseJsonText(extractOutputText(response));
  return {
    ok: true,
    meaningful: result.meaningful === true,
    feedback: String(result.feedback || '').slice(0, 600),
    reason: String(result.reason || '').slice(0, 600),
    word
  };
}
async function createVoiceToken(userId) {
  if (!OPENAI_API_KEY) { const e = new Error('Guardian voice is not configured.'); e.code = 'GUARDIAN_VOICE_NOT_CONFIGURED'; throw e; }
  const safetyId = crypto.createHash('sha256').update(String(userId), 'utf8').digest('hex').slice(0, 64);
  const response = await requestJson('https://api.openai.com/v1/realtime/client_secrets', 'POST', {
    Authorization: 'Bearer ' + OPENAI_API_KEY,
    'OpenAI-Safety-Identifier': safetyId
  }, {
    expires_after: { anchor: 'created_at', seconds: 60 },
    session: {
      type: 'realtime',
      model: 'gpt-realtime-2.1-mini',
      output_modalities: ['audio'],
      instructions: 'You are FundB Guardian, a careful current-affairs verification assistant. Be transparent about uncertainty. Do not claim to verify an answer without sources. Never promise rewards or make account decisions.',
      audio: { input: { turn_detection: { type: 'server_vad' } }, output: { voice: 'marin' } }
    }
  }, 25000);
  const value = response.value || response.client_secret && response.client_secret.value;
  if (typeof value !== 'string' || !value.startsWith('ek_')) throw new Error('Guardian voice provider did not return a valid short-lived session token.');
  return { ok: true, clientSecret: value, expiresAt: response.expires_at || null, model: 'gpt-realtime-2.1-mini', voice: 'marin' };
}

module.exports = async context => {
  const { req, res, log = () => {}, error = () => {} } = context;
  const origin = req.headers.origin || '';
  if (origin && !ALLOWED_ORIGINS.has(origin)) return reply(res, 403, { ok: false, code: 'ORIGIN_NOT_ALLOWED', message: 'This website is not allowed to access Guardian.' }, origin);
  if (req.method === 'OPTIONS') return res.text('', 204, headers(origin));
  if (req.method !== 'POST') return reply(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED' }, origin);
  // Appwrite injects the scoped function API key into the runtime environment.
  // Do not depend on a client-supplied or forwarded X-Appwrite-Key header.
  const functionApiKey = process.env.APPWRITE_FUNCTION_API_KEY || req.headers['x-appwrite-key'] || '';
  if (!req.headers['x-appwrite-user-jwt']) {
    return reply(res, 401, { ok: false, code: 'AUTH_REQUIRED', message: 'Sign in to your existing FundB account before opening Guardian.' }, origin);
  }
  if (!PROJECT_ID || !functionApiKey) {
    return reply(res, 503, { ok: false, code: 'GUARDIAN_SERVER_CONFIGURATION', message: 'Guardian is temporarily unavailable. Please try again later.' }, origin);
  }
  let stage = 'account_auth';
  try {
    const account = await requestJson(API_ENDPOINT + '/account', 'GET', {
      'X-Appwrite-Project': PROJECT_ID,
      'X-Appwrite-JWT': req.headers['x-appwrite-user-jwt']
    });
    if (!account || typeof account.$id !== 'string') return reply(res, 401, { ok: false, code: 'AUTH_REQUIRED' }, origin);
    const body = readBody(req);
    body.__guardianApiKey = functionApiKey;
    let result;
    if (body.action === 'guardianQuestion') { stage = 'current_affairs_question'; result = await createCurrentAffairsTask(body, account.$id); }
    else if (body.action === 'guardianAnswer') { stage = 'current_affairs_answer'; result = await checkCurrentAffairs(body, account.$id); }
    else if (body.action === 'guardianSentenceCheck') { stage = 'sentence_check'; result = await checkSentence(body, account.$id); }
    else if (body.action === 'guardianSentenceWord') {
      stage = 'sentence_word';
      const word = WORDS[crypto.randomInt(0, WORDS.length)];
      const sentenceChallenge = { kind: 'sentence', id: crypto.randomUUID(), userId: account.$id, word, expiresAt: Date.now() + 90 * 1000 };
      const sentenceChallengeToken = sealChallenge(sentenceChallenge);
      await saveGuardianChallenge(sentenceChallenge, sentenceChallengeToken, 'sentence', functionApiKey);
      result = { ok: true, word, sentenceChallengeToken };
    } else if (body.action === 'guardianVoiceToken') { stage = 'voice_token'; result = await createVoiceToken(account.$id); }
    else return reply(res, 400, { ok: false, code: 'UNSUPPORTED_GUARDIAN_ACTION' }, origin);
    return reply(res, 200, result, origin);
  } catch (err) {
    error('Guardian v2 request failed at ' + stage + ' via ' + String(err && err.serviceName || 'internal validation') +
      '; status=' + String(err && err.serviceStatus || '') +
      '; providerCode=' + String(err && err.providerCode || '') +
      '; providerType=' + String(err && err.providerType || '') +
      '; requestId=' + String(err && err.requestId || ''));
    const status = Number.isInteger(err.statusCode) ? err.statusCode : ['GUARDIAN_AI_NOT_CONFIGURED', 'GUARDIAN_CHALLENGE_NOT_CONFIGURED', 'GUARDIAN_DATABASE_NOT_CONFIGURED', 'GUARDIAN_VOICE_NOT_CONFIGURED'].includes(err.code) ? 503 : 502;
    return reply(res, status, {
      ok: false,
      code: err.code || (status === 400 ? 'INVALID_REQUEST' : status === 409 ? 'CHALLENGE_ALREADY_USED' : status === 503 ? 'GUARDIAN_NOT_CONFIGURED' : 'GUARDIAN_' + stage.toUpperCase() + '_FAILED'),
      stage,
      message: status === 400 ? err.message : status === 503 ? 'Guardian is not fully configured yet.' : 'Guardian could not complete this request. Please try again.',
      ...(Number.isInteger(err.serviceStatus) ? { serviceStatus: err.serviceStatus } : {}),
      ...(typeof err.serviceName === 'string' ? { service: err.serviceName } : {}),
      ...(typeof err.providerCode === 'string' && err.providerCode ? { providerCode: err.providerCode } : {}),
      ...(typeof err.providerType === 'string' && err.providerType ? { providerType: err.providerType } : {}),
      ...(typeof err.requestId === 'string' && err.requestId ? { requestId: err.requestId } : {})
    }, origin);
  }
};
