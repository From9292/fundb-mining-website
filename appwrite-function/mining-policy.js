'use strict';

// Pure policy helpers for the proposed FundB mining engine.
// This module is deliberately NOT wired to the public API or Appwrite storage.
// It validates decisions only; it cannot start sessions, persist claims, or credit balances.

const crypto = require('node:crypto');

const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;
const SESSION_REWARD_TFUNDB = 3.00;
const REWARD_POLICY_VERSION = 'fundb-mining-v1';

function asDate(value, field) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    const error = new TypeError(field + ' must be a valid timestamp.');
    error.code = 'INVALID_MINING_TIMESTAMP';
    throw error;
  }
  return date;
}

function safeId(value, field) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)) {
    const error = new TypeError(field + ' is invalid.');
    error.code = 'INVALID_MINING_IDENTIFIER';
    throw error;
  }
  return value;
}

function evaluateMiningStart({ userId, activeSession = null, now }) {
  safeId(userId, 'userId');
  const current = asDate(now, 'now');
  if (activeSession && activeSession.status === 'active') {
    return { allowed: false, code: 'ACTIVE_SESSION_EXISTS' };
  }
  if (activeSession && activeSession.status !== 'completed' && activeSession.status !== 'expired') {
    return { allowed: false, code: 'SESSION_STATE_INVALID' };
  }
  // There is intentionally no advertisement count, ad event, or client reward
  // field in this decision. A future API must derive identity/time server-side.
  return {
    allowed: true,
    startedAt: current.toISOString(),
    endsAt: new Date(current.getTime() + SESSION_DURATION_MS).toISOString(),
    durationMs: SESSION_DURATION_MS
  };
}

function evaluateMiningClaim({ userId, session, now }) {
  const authenticatedUserId = safeId(userId, 'userId');
  const sessionId = safeId(session && (session.$id || session.id), 'sessionId');
  const ownerId = safeId(session && (session.user_id || session.userId), 'session.user_id');
  if (ownerId !== authenticatedUserId) {
    return { accepted: false, code: 'SESSION_USER_MISMATCH' };
  }
  if (!session || session.status !== 'active') {
    return { accepted: false, code: 'SESSION_NOT_CLAIMABLE' };
  }
  const start = asDate(session.start_time || session.startTime, 'session.start_time');
  const current = asDate(now, 'now');
  if (start.getTime() > current.getTime()) {
    return { accepted: false, code: 'SESSION_START_IN_FUTURE' };
  }
  const endsAt = start.getTime() + SESSION_DURATION_MS;
  if (current.getTime() < endsAt) {
    return { accepted: false, code: 'SESSION_NOT_EXPIRED' };
  }
  if (session.claimedAt || session.claimed_at || session.reward_transaction_id) {
    return { accepted: false, code: 'SESSION_ALREADY_CLAIMED' };
  }
  const idempotencyKey = crypto.createHash('sha256')
    .update(REWARD_POLICY_VERSION + ':' + authenticatedUserId + ':' + sessionId, 'utf8')
    .digest('hex');
  return {
    accepted: true,
    userId: authenticatedUserId,
    sessionId,
    amount: SESSION_REWARD_TFUNDB,
    asset: 'tFUNDB',
    policyVersion: REWARD_POLICY_VERSION,
    idempotencyKey,
    claimableAt: new Date(endsAt).toISOString()
  };
}

module.exports = {
  SESSION_DURATION_MS,
  SESSION_REWARD_TFUNDB,
  REWARD_POLICY_VERSION,
  evaluateMiningStart,
  evaluateMiningClaim
};
