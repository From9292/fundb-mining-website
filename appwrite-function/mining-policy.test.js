'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const policy = require('./mining-policy');

const DAY = 24 * 60 * 60 * 1000;
const date = value => new Date(value);

test('proposed mining start is independent of advertising and uses server-supplied time', () => {
  const now = date('2026-12-10T00:00:00.000Z');
  const result = policy.evaluateMiningStart({ userId: 'user-1', now });
  assert.equal(result.allowed, true);
  assert.equal(result.startedAt, now.toISOString());
  assert.equal(result.endsAt, new Date(now.getTime() + DAY).toISOString());
  assert.equal(result.durationMs, DAY);
  assert.equal(Object.hasOwn(result, 'adCount'), false);
});

test('start rejects a second active session', () => {
  const result = policy.evaluateMiningStart({
    userId: 'user-1',
    activeSession: { status: 'active' },
    now: date('2026-12-10T00:00:00.000Z')
  });
  assert.deepEqual(result, { allowed: false, code: 'ACTIVE_SESSION_EXISTS' });
});

test('claim is unavailable one millisecond before 24 hours', () => {
  const result = policy.evaluateMiningClaim({
    userId: 'user-1',
    session: { $id: 'session-1', user_id: 'user-1', status: 'active', start_time: '2026-12-09T00:00:00.000Z' },
    now: date('2026-12-09T23:59:59.999Z')
  });
  assert.deepEqual(result, { accepted: false, code: 'SESSION_NOT_EXPIRED' });
});

test('claim at 24 hours returns the fixed proposed 3.00 tFUNDB amount', () => {
  const result = policy.evaluateMiningClaim({
    userId: 'user-1',
    session: { $id: 'session-1', user_id: 'user-1', status: 'active', start_time: '2026-12-09T00:00:00.000Z' },
    now: date('2026-12-10T00:00:00.000Z')
  });
  assert.equal(result.accepted, true);
  assert.equal(result.amount, 3.00);
  assert.equal(result.asset, 'tFUNDB');
  assert.equal(result.policyVersion, policy.REWARD_POLICY_VERSION);
  assert.match(result.idempotencyKey, /^[a-f0-9]{64}$/);
});

test('claim idempotency key is stable for the same user and session', () => {
  const input = {
    userId: 'user-1',
    session: { $id: 'session-1', user_id: 'user-1', status: 'active', start_time: '2026-12-09T00:00:00.000Z' },
    now: date('2026-12-10T00:00:00.000Z')
  };
  assert.equal(
    policy.evaluateMiningClaim(input).idempotencyKey,
    policy.evaluateMiningClaim(input).idempotencyKey
  );
});

test('claim rejects another user and already-claimed sessions', () => {
  const base = { $id: 'session-1', user_id: 'user-1', status: 'active', start_time: '2026-12-09T00:00:00.000Z' };
  const now = date('2026-12-10T00:00:00.000Z');
  assert.deepEqual(policy.evaluateMiningClaim({
    userId: 'user-2', session: base, now
  }), { accepted: false, code: 'SESSION_USER_MISMATCH' });
  assert.deepEqual(policy.evaluateMiningClaim({
    userId: 'user-1', session: { ...base, claimedAt: '2026-12-10T00:00:00.000Z' }, now
  }), { accepted: false, code: 'SESSION_ALREADY_CLAIMED' });
});

test('claim rejects invalid identifiers and future session starts', () => {
  assert.throws(() => policy.evaluateMiningStart({
    userId: '', now: date('2026-12-10T00:00:00.000Z')
  }), { code: 'INVALID_MINING_IDENTIFIER' });
  assert.deepEqual(policy.evaluateMiningClaim({
    userId: 'user-1',
    session: { $id: 'session-1', user_id: 'user-1', status: 'active', start_time: '2026-12-11T00:00:00.000Z' },
    now: date('2026-12-10T00:00:00.000Z')
  }), { accepted: false, code: 'SESSION_START_IN_FUTURE' });
});
