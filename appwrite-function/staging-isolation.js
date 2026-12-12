'use strict';

// A staging rewards API must never inherit the production database defaults.
// Set FUNDB_ENVIRONMENT=staging on the staging Appwrite Function and provide
// every table ID from a separate staging database before enabling writes.
const REQUIRED_STAGING_TABLE_ENV = Object.freeze([
  'FUNDB_PROFILE_TABLE_ID',
  'FUNDB_MISSION_SUBMISSIONS_TABLE_ID',
  'FUNDB_DEVICE_REGISTRY_TABLE_ID',
  'FUNDB_MINING_SESSIONS_TABLE_ID',
  'FUNDB_MINING_LOCKS_TABLE_ID',
  'FUNDB_USERS_LEDGER_TABLE_ID',
  'FUNDB_MINING_AUDIT_TABLE_ID'
]);

function getStagingIsolationError(env = {}) {
  const isStaging = String(env.FUNDB_ENVIRONMENT || '').trim().toLowerCase() === 'staging' ||
    String(env.APPWRITE_FUNCTION_ID || '').trim() === 'FundBRewardsAPIStaging';
  if (!isStaging) return null;

  const databaseId = String(env.FUNDB_DATABASE_ID || '').trim();
  const missing = REQUIRED_STAGING_TABLE_ENV.filter(name => !String(env[name] || '').trim());
  if (!databaseId || databaseId === 'fundB_database' || missing.length) {
    return {
      code: 'STAGING_DATABASE_NOT_ISOLATED',
      missingTableEnvironment: missing,
      productionDatabaseSelected: databaseId === 'fundB_database'
    };
  }
  return null;
}

module.exports = { REQUIRED_STAGING_TABLE_ENV, getStagingIsolationError };
