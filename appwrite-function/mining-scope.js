'use strict';

// Cloudflare Pages production uses the project root hostname. Every Pages
// subdomain is a preview deployment (branch alias or immutable deployment URL)
// and therefore receives an isolated mining namespace in the shared database.
const PRODUCTION_HOST = 'fundb-mining-website.pages.dev';
const STAGING_PREFIX = 'staging:';

function isPreviewOrigin(origin) {
  try {
    const parsed = new URL(String(origin || ''));
    return parsed.protocol === 'https:' &&
      parsed.hostname.endsWith('.' + PRODUCTION_HOST);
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
