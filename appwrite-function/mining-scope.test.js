'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { STAGING_ORIGIN, resolveMiningStorageUserId } = require('./mining-scope');

test('staging origin receives a separate storage identity', () => {
  assert.equal(resolveMiningStorageUserId('user-123', STAGING_ORIGIN), 'staging:user-123');
});

test('production origin retains the original authenticated identity', () => {
  assert.equal(resolveMiningStorageUserId('user-123', 'https://fundb-mining-website.pages.dev'), 'user-123');
});

test('unknown or missing origin never selects the staging namespace', () => {
  assert.equal(resolveMiningStorageUserId('user-123', ''), 'user-123');
  assert.equal(resolveMiningStorageUserId('user-123', 'https://other.example'), 'user-123');
});

test('missing authenticated identity fails closed', () => {
  assert.throws(() => resolveMiningStorageUserId('', STAGING_ORIGIN), /authenticated Appwrite user ID/);
});
