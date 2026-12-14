'use strict';

// Cloudflare Pages production uses the project root hostname. Every Pages
// subdomain is a preview deployment (branch alias or immutable deployment URL)
// and therefore receives an isolated mining namespace in the shared database.
const PRODUCTION_HOST = 'fundb-mining-website.pages.dev';
const STAGING_PREFIX = 'staging:';
// This exact Pages deployment is the user's established FundB app URL and
// owns the existing canonical mining rows. Keep other preview hosts isolated.
const CANONICAL_MINING_ORIGINS = new Set([
  'https://87642894.fundb-mining-website.pages.dev',
  'https://fundb-secure-mining-staging.fundb-mining-website.pages.dev'
]);

function isPreviewOrigin(origin) {
  try {
    const parsed = new URL(String(origin || ''));
    return parsed.protocol === 'https:' &&
      parsed.hostname.endsWith('.' + PRODUCTION_HOST) &&
      !CANONICAL_MINING_ORIGINS.has(parsed.origin);
  } catch (_) {
    return false;
  }
}

function resolveMiningStorageUserId(authenticatedUserId, origin) {
  const userId = String(authenticatedUserId || '').trim();
  if (!userId) throw new TypeError('An authenticated Appwrite user ID is required.');
  return isPreviewOrigin(origin) ? STAGING_PREFIX + userId : userId;
}

module.exports = { PRODUCTION_HOST, STAGING_PREFIX, isPreviewOrigin, resolveMiningStorageUserId };
