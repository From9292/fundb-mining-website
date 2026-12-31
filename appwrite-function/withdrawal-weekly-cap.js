'use strict';

const rules = require('./withdrawal-rules');
const WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_WEEKLY_UNITS = rules.MAX_WITHDRAWAL;

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function rollingWeeklyUsage(rows, now = new Date()) {
  if (!Array.isArray(rows)) fail('WITHDRAWAL_HISTORY_INVALID');
  const nowMs = new Date(now).getTime();
  if (!Number.isFinite(nowMs)) fail('WITHDRAWAL_SERVER_TIME_INVALID');
  const cutoff = nowMs - WINDOW_MS;
  let used = 0n;
  for (const row of rows) {
    const status = String(row && (row.statusCode || row.status) || '').toUpperCase();
    if (['FAILED', 'CANCELLED'].includes(status)) continue;
    if (!['QUEUED', 'PENDING', 'PENDING_SPONSOR_FUNDS', 'PROCESSING', 'CONFIRMED'].includes(status)) {
      fail('WITHDRAWAL_HISTORY_STATUS_INVALID');
    }
    const timestampValue = status === 'CONFIRMED'
      ? (row.confirmedAt || row.updatedAt || row.createdAt)
      : (row.reservedAt || row.createdAt);
    // Older legacy rows may lack a timestamp. Count them as if they occurred
    // now so missing history can never create extra weekly withdrawal capacity.
    const timestamp = timestampValue == null || timestampValue === ''
      ? nowMs : Date.parse(String(timestampValue));
    if (!Number.isFinite(timestamp) || timestamp > nowMs) {
      fail('WITHDRAWAL_HISTORY_TIMESTAMP_INVALID');
    }
    if (timestamp < cutoff) continue;
    const raw = String(row.amountUnits || '');
    if (!/^\d{1,78}$/.test(raw) || BigInt(raw) <= 0n) {
      fail('WITHDRAWAL_HISTORY_AMOUNT_INVALID');
    }
    used += BigInt(raw);
  }
  if (used > MAX_WEEKLY_UNITS) fail('WITHDRAWAL_WEEKLY_CAP_ALREADY_EXCEEDED');
  return { usedUnits: used, remainingUnits: MAX_WEEKLY_UNITS - used, windowStart: new Date(cutoff).toISOString() };
}

function validateWeeklyLimit(rows, requestedRaw, now = new Date()) {
  const usage = rollingWeeklyUsage(rows, now);
  const requested = BigInt(String(requestedRaw));
  if (requested <= 0n || usage.usedUnits + requested > MAX_WEEKLY_UNITS) {
    return { eligible: false, code: 'WITHDRAWAL_ABOVE_WEEKLY_MAXIMUM', ...usage };
  }
  return { eligible: true, ...usage };
}

module.exports = { WINDOW_MS, MAX_WEEKLY_UNITS, rollingWeeklyUsage, validateWeeklyLimit };
