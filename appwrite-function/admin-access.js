'use strict';

const APPWRITE_USER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;
const PLACEHOLDER_VALUES = new Set([
  'FUNDB_ADMIN_USER_IDS',
  'FUNDBADMINUSERIDS',
  'CHANGE_ME',
  'CHANGEME',
  'PLACEHOLDER'
]);

function parseAdminIds(value) {
  if (typeof value !== 'string') return [];
  return [...new Set(value
    .split(',')
    .map(item => item.trim())
    .filter(item =>
      APPWRITE_USER_ID_PATTERN.test(item) &&
      !PLACEHOLDER_VALUES.has(item.toUpperCase())
    ))];
}

function getAdminIds(env = process.env) {
  const configured = parseAdminIds(env.FUNDB_ADMIN_USER_IDS || '');
  if (configured.length > 0) return configured;

  // Compatibility fallback for the existing FundB variable spelling.
  // Invalid placeholder values are rejected and never grant access.
  return parseAdminIds(env.FUNDBADMINUSERIDS || '');
}

module.exports = { parseAdminIds, getAdminIds };
