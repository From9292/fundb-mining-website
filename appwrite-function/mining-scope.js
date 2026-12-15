'use strict';

// Keep the existing Appwrite mining rows and balances on the authenticated
// user ID. Only the user's canonical staging hostname may access them.
// Never migrate, rename, or recreate existing ledger/session records here.
const PRODUCTION_ORIGIN = 'https://fundb-mining-website.pages.dev';
const MINING_STAGING_ORIGIN = 'https://fundb-secure-mining-staging.fundb-mining-website.pages.dev';
const PRODUCTION_HOST = 'fundb-mining-website.pages.dev';
const STAGING_PREFIX = 'staging:';

function parseOrigin(origin) {
  try {
    const raw = String(origin || '').trim();
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || parsed.origin !== raw) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function isPreviewOrigin(origin) {
  const parsed = parseOrigin(origin);
  return Boolean(parsed && parsed.hostname.endsWith('.' + PRODUCTION_HOST));
}

function resolveMiningStorageUserId(authenticatedUserId, origin, clientOrigin) {
  const userId = String(authenticatedUserId || '').trim();
  if (!userId) throw new TypeError('An authenticated Appwrite user ID is required.');

  // Appwrite Functions.createExecution may omit the browser Origin header.
  // In that case, accept only the exact origin supplied by the signed-in
  // FundB client. A present Origin header always takes precedence.
  const suppliedOrigin = String(origin || '').trim() ? origin : clientOrigin;
  const parsed = parseOrigin(suppliedOrigin);
  if (parsed && (parsed.origin === MINING_STAGING_ORIGIN || parsed.origin === PRODUCTION_ORIGIN)) {
    // Preserve the existing canonical identity so all previously earned
    // balance, active session, streak and audit rows remain visible.
    return userId;
  }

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
