'use strict';

// Pure planning helpers for the staging FIFO withdrawal queue.
// This module deliberately performs no I/O and cannot submit blockchain transfers.
// Persistence and reservation must be wrapped by the single-writer coordinator and
// an Appwrite TablesDB transaction before this planner is connected to requests.

function units(value, field) {
  const raw = String(value == null ? '' : value);
  if (!/^\\d{1,78}$/.test(raw)) {
    const error = new Error('INVALID_' + field.toUpperCase());
    error.code = 'INVALID_' + field.toUpperCase();
    throw error;
  }
  return BigInt(raw);
}

function treasurySnapshot(row) {
  if (!row || row.featureEnabled !== true ||
      row.controlKey !== 'FUNDB_WITHDRAWAL_TREASURY') {
    const error = new Error('TREASURY_NOT_READY');
    error.code = 'TREASURY_NOT_READY';
    throw error;
  }
  const snapshot = {
    allocation: units(row.allocationUnits, 'allocation'),
    paid: units(row.paidUnits, 'paid'),
    reserved: units(row.reservedUnits, 'reserved'),
    dailyCap: units(row.dailyCapUnits, 'daily_cap'),
    dailyPaid: units(row.dailyPaidUnits, 'daily_paid'),
    dailyReserved: units(row.dailyReservedUnits, 'daily_reserved'),
    weeklyCap: units(row.weeklyCapUnits, 'weekly_cap'),
    weeklyPaid: units(row.weeklyPaidUnits, 'weekly_paid'),
    weeklyReserved: units(row.weeklyReservedUnits, 'weekly_reserved')
  };
  if (snapshot.dailyCap <= 0n || snapshot.weeklyCap <= 0n ||
      snapshot.allocation <= 0n || snapshot.dailyCap > snapshot.weeklyCap ||
      snapshot.weeklyCap > snapshot.allocation ||
      snapshot.paid + snapshot.reserved > snapshot.allocation ||
      snapshot.dailyPaid + snapshot.dailyReserved > snapshot.dailyCap ||
      snapshot.weeklyPaid + snapshot.weeklyReserved > snapshot.weeklyCap) {
    const error = new Error('TREASURY_CAPACITY_INVARIANT_FAILED');
    error.code = 'TREASURY_CAPACITY_INVARIANT_FAILED';
    throw error;
  }
  return snapshot;
}

function compareQueueOrder(a, b) {
  const aTime = Date.parse(a.createdAt || '');
  const bTime = Date.parse(b.createdAt || '');
  if (!Number.isFinite(aTime) || !Number.isFinite(bTime)) {
    const error = new Error('QUEUE_TIMESTAMP_INVALID');
    error.code = 'QUEUE_TIMESTAMP_INVALID';
    throw error;
  }
  if (aTime !== bTime) return aTime - bTime;
  return String(a.$id || a.requestId || '').localeCompare(String(b.$id || b.requestId || ''));
}

// Strict FIFO: if the oldest eligible request cannot fit the remaining
// capacity, later requests do not jump ahead. The caller must persist the
// returned reservations atomically under a single-writer lock.
function planFifoReservations({ treasury, requests, userWeeklyUsage = {}, userWeeklyCapUnits = '105000000000000000000' }) {
  const snapshot = treasurySnapshot(treasury);
  if (!Array.isArray(requests)) {
    const error = new Error('QUEUE_REQUESTS_INVALID');
    error.code = 'QUEUE_REQUESTS_INVALID';
    throw error;
  }
  const ordered = requests
    .filter(row => String(row.statusCode || row.status || '').toUpperCase() === 'QUEUED')
    .slice()
    .sort(compareQueueOrder);
  const userCap = units(userWeeklyCapUnits, 'user_weekly_cap');
  if (userCap !== 105000000000000000000n) {
    const error = new Error('USER_WEEKLY_CAP_MUST_BE_105_FUNDB');
    error.code = 'USER_WEEKLY_CAP_MUST_BE_105_FUNDB';
    throw error;
  }
  if (!userWeeklyUsage || typeof userWeeklyUsage !== 'object' || Array.isArray(userWeeklyUsage)) {
    const error = new Error('USER_WEEKLY_USAGE_INVALID');
    error.code = 'USER_WEEKLY_USAGE_INVALID';
    throw error;
  }
  const perUserUsed = new Map();
  for (const [userId, raw] of Object.entries(userWeeklyUsage)) {
    if (!userId) {
      const error = new Error('USER_WEEKLY_USAGE_INVALID');
      error.code = 'USER_WEEKLY_USAGE_INVALID';
      throw error;
    }
    perUserUsed.set(userId, units(raw, 'user_weekly_usage'));
    if (perUserUsed.get(userId) > userCap) {
      const error = new Error('USER_WEEKLY_CAP_ALREADY_EXCEEDED');
      error.code = 'USER_WEEKLY_CAP_ALREADY_EXCEEDED';
      throw error;
    }
  }
  let remaining = [
    snapshot.allocation - snapshot.paid - snapshot.reserved,
    snapshot.dailyCap - snapshot.dailyPaid - snapshot.dailyReserved,
    snapshot.weeklyCap - snapshot.weeklyPaid - snapshot.weeklyReserved
  ].reduce((a, b) => a < b ? a : b);
  const reservations = [];
  let reservedUnits = 0n;
  for (const row of ordered) {
    const amount = units(row.amountUnits, 'withdrawal_amount');
    if (amount <= 0n) {
      const error = new Error('QUEUE_WITHDRAWAL_AMOUNT_INVALID');
      error.code = 'QUEUE_WITHDRAWAL_AMOUNT_INVALID';
      throw error;
    }
    const userId = String(row.userId || '');
    if (!userId) {
      const error = new Error('QUEUE_REQUEST_OWNER_MISSING');
      error.code = 'QUEUE_REQUEST_OWNER_MISSING';
      throw error;
    }
    const userUsed = perUserUsed.get(userId) || 0n;
    if (amount > remaining || userUsed + amount > userCap) break;
    reservations.push({
      requestId: String(row.$id || row.requestId || ''),
      userId,
      amountUnits: amount.toString()
    });
    reservedUnits += amount;
    remaining -= amount;
    perUserUsed.set(userId, userUsed + amount);
  }
  return {
    reservations,
    reservedUnits: reservedUnits.toString(),
    blockedByCapacity: ordered.length > reservations.length,
    nextRequestId: ordered[reservations.length]
      ? String(ordered[reservations.length].$id || ordered[reservations.length].requestId || '')
      : null
  };
}

module.exports = { units, treasurySnapshot, compareQueueOrder, planFifoReservations };
