'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { REQUIRED_STAGING_TABLE_ENV, getStagingIsolationError } = require('../staging-isolation');

test('staging rewards API is blocked when it would use the production database', () => {
  const error = getStagingIsolationError({
    FUNDB_ENVIRONMENT: 'staging',
    FUNDB_DATABASE_ID: 'fundB_database',
    ...Object.fromEntries(REQUIRED_STAGING_TABLE_ENV.map(name => [name, 'staging-table-id']))
  });
  assert.equal(error.code, 'STAGING_DATABASE_NOT_ISOLATED');
  assert.equal(error.productionDatabaseSelected, true);
});

test('staging rewards API is blocked until every staging table ID is explicit', () => {
  const error = getStagingIsolationError({
    APPWRITE_FUNCTION_ID: 'FundBRewardsAPIStaging',
    FUNDB_DATABASE_ID: 'fundB_staging_database',
    FUNDB_PROFILE_TABLE_ID: 'staging-profile'
  });
  assert.equal(error.code, 'STAGING_DATABASE_NOT_ISOLATED');
  assert.ok(error.missingTableEnvironment.includes('FUNDB_MINING_LOCKS_TABLE_ID'));
  assert.ok(error.missingTableEnvironment.includes('FUNDB_USERS_LEDGER_TABLE_ID'));
});

test('staging rewards API is allowed only with a separate database and explicit table IDs', () => {
  const env = {
    FUNDB_ENVIRONMENT: 'staging',
    FUNDB_DATABASE_ID: 'fundB_staging_database',
    ...Object.fromEntries(REQUIRED_STAGING_TABLE_ENV.map(name => [name, 'staging-' + name.toLowerCase()]))
  };
  assert.equal(getStagingIsolationError(env), null);
});

test('production rewards API keeps its existing configuration behavior', () => {
  assert.equal(getStagingIsolationError({ FUNDB_DATABASE_ID: 'fundB_database' }), null);
});
