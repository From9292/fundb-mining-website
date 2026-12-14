'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isPreviewOrigin, resolveMiningStorageUserId } = require('./mining-scope');

test('stable staging branch origin receives a separate storage identity', () => {
  const origin = 'https://fundb-mining-minimal-repair-staging.fundb-mining-website.pages.dev';
  assert.equal(isPreviewOrigin(origin), true);
  assert.equal(resolveMiningStorageUserId('user-123', origin), 'staging:user-123');
});

test('immutable Cloudflare preview deployments are also isolated', () => {
  const origin = 'https://d6d9949d.fundb-mining-website.pages.dev';
  assert.equal(isPreviewOrigin(origin), true);
  assert.equal(resolveMiningStorageUserId('user-123', origin), 'staging:user-123');
});

test('the established FundB immutable app URL retains its existing canonical mining identity', () => {
  const origin = 'https://87642894.fundb-mining-website.pages.dev';
  assert.equal(isPreviewOrigin(origin), false);
  assert.equal(resolveMiningStorageUserId('user-123', origin), 'user-123');
});

test('the secure mining dashboard branch alias shares the canonical session identity', () => {
  const origin = 'https://fundb-mining-minimal-repair-staging.fundb-mining-website.pages.dev';
  assert.equal(isPreviewOrigin(origin), false);
  assert.equal(resolveMiningStorageUserId('user-123', origin), 'user-123');
});

test('production root hostname retains the original authenticated identity', () => {
  const origin = 'https://fundb-mining-website.pages.dev';
  assert.equal(isPreviewOrigin(origin), false);
  assert.equal(resolveMiningStorageUserId('user-123', origin), 'user-123');
});

test('unrelated and missing origins never select the staging namespace', () => {
  assert.equal(resolveMiningStorageUserId('user-123', ''), 'user-123');
  assert.equal(resolveMiningStorageUserId('user-123', 'https://other.example'), 'user-123');
});

test('missing authenticated identity fails closed', () => {
  assert.throws(() => resolveMiningStorageUserId('', 'https://fundb-mining-minimal-repair-staging.fundb-mining-website.pages.dev'), /authenticated Appwrite user ID/);
});
