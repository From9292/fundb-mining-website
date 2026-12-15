'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isPreviewOrigin,
  MINING_STAGING_ORIGIN,
  PRODUCTION_ORIGIN,
  resolveMiningStorageUserId
} = require('./mining-scope');

test('the canonical secure-mining staging origin retains the existing Appwrite user identity', () => {
  assert.equal(isPreviewOrigin(MINING_STAGING_ORIGIN), true);
  assert.equal(resolveMiningStorageUserId('user-123', MINING_STAGING_ORIGIN), 'user-123');
  assert.equal(resolveMiningStorageUserId('user-123', '', MINING_STAGING_ORIGIN), 'user-123');
});

test('the production root origin retains the existing authenticated identity', () => {
  assert.equal(isPreviewOrigin(PRODUCTION_ORIGIN), false);
  assert.equal(resolveMiningStorageUserId('user-123', PRODUCTION_ORIGIN), 'user-123');
  assert.equal(resolveMiningStorageUserId('user-123', '', PRODUCTION_ORIGIN), 'user-123');
});

test('the previously supplied incorrect hash preview is rejected instead of sharing canonical records', () => {
  assert.throws(
    () => resolveMiningStorageUserId('user-123', 'https://87642894.fundb-mining-website.pages.dev'),
    error => error.code === 'MINING_ORIGIN_NOT_AUTHORIZED'
  );
});

test('other branch previews and immutable previews are rejected', () => {
  for (const origin of [
    'https://fundb-production-hardening.fundb-mining-website.pages.dev',
    'https://d6d9949d.fundb-mining-website.pages.dev',
    'https://some-other-branch.fundb-mining-website.pages.dev'
  ]) {
    assert.equal(isPreviewOrigin(origin), true);
    assert.throws(
      () => resolveMiningStorageUserId('user-123', origin),
      error => error.code === 'MINING_ORIGIN_NOT_AUTHORIZED'
    );
  }
});

test('missing, malformed, non-HTTPS and unrelated origins fail closed', () => {
  for (const origin of ['', 'not-a-url', 'http://fundb-secure-mining-staging.fundb-mining-website.pages.dev', 'https://other.example']) {
    assert.throws(
      () => resolveMiningStorageUserId('user-123', origin),
      error => error.code === 'MINING_ORIGIN_NOT_AUTHORIZED'
    );
  }
});

test('an untrusted client-supplied origin is rejected when Appwrite omits Origin', () => {
  assert.throws(
    () => resolveMiningStorageUserId('user-123', '', 'https://87642894.fundb-mining-website.pages.dev'),
    error => error.code === 'MINING_ORIGIN_NOT_AUTHORIZED'
  );
});

test('a present untrusted Origin header cannot be bypassed by a trusted body fallback', () => {
  assert.throws(
    () => resolveMiningStorageUserId('user-123', 'https://87642894.fundb-mining-website.pages.dev', MINING_STAGING_ORIGIN),
    error => error.code === 'MINING_ORIGIN_NOT_AUTHORIZED'
  );
});

test('missing authenticated identity fails closed', () => {
  assert.throws(
    () => resolveMiningStorageUserId('', MINING_STAGING_ORIGIN),
    /authenticated Appwrite user ID/
  );
});
