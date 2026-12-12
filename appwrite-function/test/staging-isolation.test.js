'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  REQUIRED_STAGING_TABLE_ENV,
  REQUIRED_STAGING_NAME_ENV,
  getStagingIsolationError
} = require('../staging-isolation');

function isolatedStagingEnv(overrides = {}) {
  return {
    FUNDB_ENVIRONMENT: 'staging',
    FUNDB_DATABASE_ID: 'fundB_database',
    ...Object.fromEntries(REQUIRED_STAGING_TABLE_ENV.map((name, index) => [name, 'fundb_staging_table_' + index])),
    FUNDB_USERS_LEDGER_TABLE_NAME: 'users_ledger_staging',
    FUNDB_MINING_AUDIT_TABLE_NAME: 'mining_audit_log_staging',
    ...overrides
  };
}

test('staging is allowed inside the existing FundB database with separate tables', () => {
  assert.equal(getStagingIsolationError(isolatedStagingEnv()), null);
});

test('staging is blocked until every separate table ID and unique table name is configured', () => {
  const env = isolatedStagingEnv();
  delete env.FUNDB_MINING_LOCKS_TABLE_ID;
  delete env.FUNDB_MINING_AUDIT_TABLE_NAME;
  const error = getStagingIsolationError(env);
  assert.ok(error.missingTableEnvironment.includes('FUNDB_MINING_LOCKS_TABLE_ID'));
  assert.ok(error.missingTableEnvironment.includes('FUNDB_MINING_AUDIT_TABLE_NAME'));
});

test('staging is blocked if any production table ID is selected', () => {
  const error = getStagingIsolationError(isolatedStagingEnv({
    FUNDB_USERS_LEDGER_TABLE_ID: 'fundBusers_ledger'
  }));
  assert.ok(error.productionTableIdsSelected.includes('fundBusers_ledger'));
});

test('staging is blocked if production ledger or audit table names are selected', () => {
  const error = getStagingIsolationError(isolatedStagingEnv({
    FUNDB_USERS_LEDGER_TABLE_NAME: 'users_ledger'
  }));
  assert.ok(error.productionTableNamesSelected.includes('users_ledger'));
});

test('staging is blocked if two settings point to the same table ID', () => {
  const error = getStagingIsolationError(isolatedStagingEnv({
    FUNDB_MINING_AUDIT_TABLE_ID: 'fundb_staging_table_5'
  }));
  assert.ok(error.duplicateTableIds.includes('fundb_staging_table_5'));
});

test('production rewards API keeps its existing configuration behavior', () => {
  assert.equal(getStagingIsolationError({ FUNDB_DATABASE_ID: 'fundB_database' }), null);
});
