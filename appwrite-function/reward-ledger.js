'use strict';

// Pure, server-side reward arithmetic and schema checks for FundB's
// ad-free 24-hour test mining. This module does not perform Appwrite writes.
const SESSION_SECONDS = 24 * 60 * 60;
const SESSION_REWARD_MICRO = 3_000_000;
const MICRO_PER_TOKEN = 1_000_000;
const ILLUSTRATIVE_USD_PER_TOKEN = 0.60;
const MINING_CLAIM_EVENT = 'SESSION_CLAIM';
const LEDGER_COLUMNS = Object.freeze({
  userId: 'string',
  testnetBalance: 'double',
  sessionStartTime: 'datetime',
  sessionEndTime: 'datetime',
  totalQualifiedCycles: 'integer',
  adCompletionsToday: 'integer',
  consecutiveDays: 'integer',
  lastClaimAt: 'datetime'
});
const AUDIT_COLUMNS = Object.freeze({
  userId: 'string',
  eventType: 'string',
  amount: 'double',
  txHash: 'string',
  timestamp: 'datetime'
});

function calculateSessionAccrual(sessionStartTime, now = Date.now()) {
  const startMs = Date.parse(sessionStartTime);
  const nowMs = typeof now === 'string' ? Date.parse(now) : Number(now);
  if (!Number.isFinite(startMs) || !Number.isFinite(nowMs) || startMs > nowMs) {
    const error = new Error('The mining session start time is invalid.');
    error.code = 'INVALID_MINING_SESSION_TIME';
    throw error;
  }

  const elapsedSeconds = Math.min(
    SESSION_SECONDS,
    Math.max(0, Math.floor((nowMs - startMs) / 1000))
  );
  // Integer micro-token arithmetic avoids floating-point drift and never
  // accrues more than the fixed 3.000000 tFUNDB session cap.
  const earnedMicro = Math.floor(
    (elapsedSeconds * SESSION_REWARD_MICRO) / SESSION_SECONDS
  );
  return {
    elapsedSeconds,
    earned: earnedMicro / MICRO_PER_TOKEN,
    earnedMicro,
    remainingSeconds: SESSION_SECONDS - elapsedSeconds,
    claimable: elapsedSeconds === SESSION_SECONDS
  };
}

function validateColumnContract(table, requiredColumns) {
  const columns = Array.isArray(table && table.columns)
    ? table.columns
    : Array.isArray(table && table.attributes)
      ? table.attributes
      : [];
  if (!columns.length) {
    const error = new Error('Appwrite did not return table column metadata.');
    error.code = 'REWARD_SCHEMA_UNAVAILABLE';
    throw error;
  }

  const byName = new Map(columns.map(column => [
    String(column.key || column.keyName || column.name || '').trim(),
    String(column.type || '').trim().toLowerCase()
  ]));
  const missing = [];
  const mismatched = [];
  for (const [name, expectedType] of Object.entries(requiredColumns || {})) {
    const actualType = byName.get(name);
    if (!actualType) missing.push(name);
    else if (actualType !== String(expectedType).toLowerCase()) {
      mismatched.push({ name, expected: String(expectedType).toLowerCase(), actual: actualType });
    }
  }
  if (missing.length || mismatched.length) {
    const error = new Error('The existing FundB reward table does not match its verified schema contract.');
    error.code = 'REWARD_SCHEMA_MISMATCH';
    error.missingColumns = missing;
    error.mismatchedColumns = mismatched;
    throw error;
  }
  return true;
}

module.exports = {
  SESSION_SECONDS,
  SESSION_REWARD_MICRO,
  ILLUSTRATIVE_USD_PER_TOKEN,
  MINING_CLAIM_EVENT,
  LEDGER_COLUMNS,
  AUDIT_COLUMNS,
  calculateSessionAccrual,
  validateColumnContract
};
