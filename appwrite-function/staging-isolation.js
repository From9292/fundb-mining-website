'use strict';

// Staging may share the existing Appwrite database, but MUST use separate
// tables and distinct table names. This avoids requiring a second database
// while preventing staging reads/writes from touching production records.
const REQUIRED_STAGING_TABLE_ENV = Object.freeze([
  'FUNDB_PROFILE_TABLE_ID',
  'FUNDB_MISSION_SUBMISSIONS_TABLE_ID',
  'FUNDB_DEVICE_REGISTRY_TABLE_ID',
  'FUNDB_MINING_SESSIONS_TABLE_ID',
  'FUNDB_MINING_LOCKS_TABLE_ID',
  'FUNDB_USERS_LEDGER_TABLE_ID',
  'FUNDB_MINING_AUDIT_TABLE_ID'
]);

const REQUIRED_STAGING_NAME_ENV = Object.freeze([
  'FUNDB_USERS_LEDGER_TABLE_NAME',
  'FUNDB_MINING_AUDIT_TABLE_NAME'
]);

const PRODUCTION_TABLE_IDS = new Set([
  '6aedcd650007f44a070f',       // Existing FundB profile table
  'fundb_mission_submissions',  // Existing mission submissions table
  'fundb_device_registry',      // Existing device registry table
  'mining_sessions',            // Existing mining sessions table
  '6b1a7f72001b95d516eb',       // Existing mining lock table
  'fundBusers_ledger',          // Existing users ledger table
  'fundBmining_audit_log'       // Existing mining audit table
]);

const PRODUCTION_TABLE_NAMES = new Set(['users_ledger', 'mining_audit_log']);

function getStagingIsolationError(env = {}) {
  const isStaging = String(env.FUNDB_ENVIRONMENT || '').trim().toLowerCase() === 'staging' ||
    String(env.APPWRITE_FUNCTION_ID || '').trim() === 'FundBRewardsAPIStaging';
  if (!isStaging) return null;

  const missing = [
    ...REQUIRED_STAGING_TABLE_ENV,
    ...REQUIRED_STAGING_NAME_ENV
  ].filter(name => !String(env[name] || '').trim());

  const configuredIds = REQUIRED_STAGING_TABLE_ENV
    .map(name => String(env[name] || '').trim())
    .filter(Boolean);
  const duplicateIds = configuredIds.filter((id, index) => configuredIds.indexOf(id) !== index);
  const productionIds = configuredIds.filter(id => PRODUCTION_TABLE_IDS.has(id));
  const configuredNames = REQUIRED_STAGING_NAME_ENV
    .map(name => String(env[name] || '').trim().toLowerCase())
    .filter(Boolean);
  const productionNames = configuredNames.filter(name => PRODUCTION_TABLE_NAMES.has(name));
  const databaseId = String(env.FUNDB_DATABASE_ID || env.FUNBDATAID || 'fundB_database').trim();

  if (missing.length || duplicateIds.length || productionIds.length || productionNames.length) {
    return {
      code: 'STAGING_DATABASE_NOT_ISOLATED',
      missingTableEnvironment: missing,
      duplicateTableIds: [...new Set(duplicateIds)],
      productionTableIdsSelected: [...new Set(productionIds)],
      productionTableNamesSelected: [...new Set(productionNames)],
      databaseId
    };
  }
  return null;
}

module.exports = {
  REQUIRED_STAGING_TABLE_ENV,
  REQUIRED_STAGING_NAME_ENV,
  PRODUCTION_TABLE_IDS,
  getStagingIsolationError
};
