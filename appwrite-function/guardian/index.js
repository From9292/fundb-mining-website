'use strict';

// Dedicated Guardian-only Appwrite Function entrypoint.
// The shared handler contains the existing FundB API implementation, but this
// wrapper exposes only the two Guardian actions. Profile, mission, referral,
// device, wallet, and transaction actions are rejected before any API call.
const sharedHandler = require('../index.js');

function readBody(req) {
  if (req.bodyJson && typeof req.bodyJson === 'object' && !Array.isArray(req.bodyJson)) {
    return req.bodyJson;
  }
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    return req.body;
  }
  for (const raw of [req.body, req.bodyRaw]) {
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch (_) {
        return {};
      }
    }
  }
  return {};
}

module.exports = async context => {
  const { req, res } = context;
  if (req.method === 'OPTIONS') return sharedHandler(context);
  if (req.method !== 'POST') {
    return res.json({ ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.' }, 405, {
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff'
    });
  }

  const body = readBody(req);
  const allowed = new Set(['guardianFactCheck', 'guardianVoiceToken']);
  if (!allowed.has(body.action)) {
    return res.json({
      ok: false,
      code: 'GUARDIAN_ACTION_ONLY',
      message: 'This endpoint accepts Guardian fact-check and voice actions only.'
    }, 403, {
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff'
    });
  }

  return sharedHandler(context);
};
