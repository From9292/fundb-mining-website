'use strict';

// Only the user's explicitly designated FundB staging website may access the
// shared staging mining namespace. Other Pages previews must fail closed so
// an old/incorrect preview cannot start, claim, or alter the same account's
// mining sessions and balance.
const PRODUCTION_ORIGIN = 'https://fundb-mining-website.pages.dev';
const MINING_STAGING_ORIGIN = 'https://fundb-secure-mining-staging.fundb-mining-website.pages.dev';
const PRODUCTION_HOST = 'fundb-mining-website.pages.dev';
const STAGING_PREFIX = 'staging:';

function parseOrigin(origin) {
  try {
    const parsed = new URL(String(origin || ''));
    if (parsed.protocol !== 'https:' || parsed.origin !== String(origin || '').trim()) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function isPreviewOrigin(origin) {
  const parsed = parseOrigin(origin);
  return Boolean(parsed && parsed.hostname.endsWith('.' + PRODUCTION_HOST));
}

function resolveMiningStorageUserId(authenticatedUserId, origin) {
  const userId = String(authenticatedUserId || '').trim();
  if (!userId) throw new TypeError('An authenticated Appwrite user ID is required.');

  const parsed = parseOrigin(origin);
  if (!parsed) {
    const error = new Error('Mining is available only from the approved FundB website.');
    error.code = 'MINING_ORIGIN_NOT_AUTHORIZED';
    throw error;
  }

  if (parsed.origin === MINING_STAGING_ORIGIN) return STAGING_PREFIX + userId;
  if (parsed.origin === PRODUCTION_ORIGIN) return userId;

  const error = new Error('Mining is unavailable on this FundB preview address.');
  error.code = 'MINING_ORIGIN_NOT_AUTHORIZED';
  throw error;
}

module.exports = {
  PRODUCTION_HOST,
  PRODUCTION_ORIGIN,
  MINING_STAGING_ORIGIN,
  STAGING_PREFIX,
  isPreviewOrigin,
  resolveMiningStorageUserId
};
