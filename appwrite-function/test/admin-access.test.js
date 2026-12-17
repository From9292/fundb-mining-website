'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAdminIds, getAdminIds } = require('../admin-access');

const validId = '6afccb6d00277313a897';
const secondId = '6afbee8500163626863a';

test('accepts standard and custom Appwrite IDs and deduplicates', () => {
  assert.deepEqual(parseAdminIds(` ${validId}, verified-admin-42, ${secondId}, ${validId} `), [validId, 'verified-admin-42', secondId]);
});

test('rejects literal environment-variable names and placeholder values', () => {
  assert.deepEqual(parseAdminIds('FUNDB_ADMIN_USER_IDS, FUNDBADMINUSERIDS, PLACEHOLDER, CHANGE_ME'), []);
});

test('uses canonical variable when it contains valid IDs', () => {
  assert.deepEqual(getAdminIds({
    FUNDB_ADMIN_USER_IDS: validId,
    FUNDBADMINUSERIDS: secondId
  }), [validId]);
});

test('falls back to the existing legacy variable when canonical value is a placeholder', () => {
  assert.deepEqual(getAdminIds({
    FUNDB_ADMIN_USER_IDS: 'FUNDB_ADMIN_USER_IDS',
    FUNDBADMINUSERIDS: validId
  }), [validId]);
});

test('fails closed when both variables are missing or invalid', () => {
  assert.deepEqual(getAdminIds({
    FUNDB_ADMIN_USER_IDS: 'not an appwrite id',
    FUNDBADMINUSERIDS: 'FUNDBADMINUSERIDS'
  }), []);
});
