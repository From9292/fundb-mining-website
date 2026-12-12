'use strict';

// Storage namespace for the one known staging Pages origin. This does not
// change the authenticated Appwrite user ID used for authorization.
const STAGING_ORIGIN = 'https://fundb-secure-mining-staging.fundb-mining-website.pages.dev';
const STAGING_PREFIX = 'staging:';

function resolveMiningStorageUserId(authenticatedUserId, origin) {
  const userId = String(authenticatedUserId || '').trim();
  if (!userId) throw new TypeError('An authenticated Appwrite user ID is required.');
  return String(origin || '').trim().toLowerCase() === STAGING_ORIGIN
    ? STAGING_PREFIX + userId
    : userId;
}

module.exports = { STAGING_ORIGIN, STAGING_PREFIX, resolveMiningStorageUserId };
