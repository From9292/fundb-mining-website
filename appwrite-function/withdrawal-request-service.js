'use strict';

const crypto = require('crypto');
const {
  parseUnits, formatUnits, evaluateRequest, STATUS
} = require('./withdrawal-rules');

const CHAIN_ID = 97;
const TOKEN_CONTRACT = '0x6903a593920f9aa15d0673048a4d4eb40c5ee827';
const TREASURY_ROW_ID = 'FUNDB_WITHDRAWAL_TREASURY';

function reject(code, message, statusCode = 409) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  throw error;
}

function exactUnits(value, field) {
  const raw = String(value ?? '');
  if (!/^(?:0|[1-9]\d*)$/.test(raw)) reject('INVALID_EXACT_BALANCE', field + ' is not an exact integer unit string.', 503);
  return BigInt(raw);
}

function validateIdempotencyKey(value) {
  const key = String(value || '').trim();
  if (key.length < 16 || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key)) {
    reject('INVALID_IDEMPOTENCY_KEY', 'A 16–128 character idempotency key is required.', 400);
  }
  return crypto.createHash('sha256').update(key).digest('hex');
}

function utcWindows(now) {
  const time = new Date(now);
  if (!Number.isFinite(time.getTime())) reject('INVALID_SERVER_TIME', 'Server time is unavailable.', 503);
  const day = new Date(Date.UTC(time.getUTCFullYear(), time.getUTCMonth(), time.getUTCDate()));
  const mondayOffset = (day.getUTCDay() + 6) % 7;
  const week = new Date(day.getTime() - mondayOffset * 86400000);
  return { dailyWindowStart: day.toISOString(), weeklyWindowStart: week.toISOString() };
}

function sameWindow(stored, current) {
  return Boolean(stored && new Date(stored).getTime() === new Date(current).getTime());
}

function normalizeAddress(value) {
  const address = String(value || '').trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(address)) reject('INVALID_DESTINATION_ADDRESS', 'The registered BNB Smart Chain wallet address is invalid.', 400);
  return address.toLowerCase();
}

/**
 * Creates a withdrawal reservation. The store adapter MUST implement
 * runSerializable() using Appwrite transaction-bound reads and writes, with
 * conflict detection on the ledger and treasury rows. It must commit all
 * staged writes atomically or roll them all back. Do not implement this as
 * independent REST reads followed by ordinary writes.
 */
async function createWithdrawalRequest({ store, authenticatedUserId, amount, idempotencyKey, destinationAddress, now = new Date() }) {
  if (!store || typeof store.runSerializable !== 'function') {
    reject('WITHDRAWAL_STORE_UNAVAILABLE', 'The secure withdrawal transaction service is not configured.', 503);
  }
  const userId = String(authenticatedUserId || '').trim();
  if (!userId || userId.length > 255) reject('AUTHENTICATED_USER_REQUIRED', 'A verified signed-in FundB account is required.', 401);

  const amountUnits = parseUnits(amount, 'amount');
  const keyHash = validateIdempotencyKey(idempotencyKey);
  const timestamp = new Date(now);
  if (!Number.isFinite(timestamp.getTime())) reject('INVALID_SERVER_TIME', 'Server time is unavailable.', 503);
  const createdAt = timestamp.toISOString();
  const windows = utcWindows(timestamp);

  return store.runSerializable(async tx => {
    const previous = await tx.getRequestByIdempotencyKey(keyHash);
    if (previous) {
      if (previous.userId !== userId || String(previous.amountUnits) !== amountUnits.toString()) {
        reject('IDEMPOTENCY_KEY_REUSED', 'This idempotency key was already used for a different request.', 409);
      }
      return { created: false, request: previous };
    }

    const ledger = await tx.getLedgerByUserId(userId);
    if (!ledger) reject('MINING_LEDGER_NOT_FOUND', 'Your FundB mining ledger is not ready for withdrawal.', 409);
    if (ledger.userId !== userId) reject('LEDGER_USER_MISMATCH', 'The mining ledger does not match the signed-in account.', 503);

    // Never fall back to the legacy floating-point testnetBalance.
    if (ledger.balanceMigrationStatus !== 'VERIFIED') {
      reject('EXACT_BALANCE_NOT_VERIFIED', 'Your FUNDB balance is still undergoing exact-unit verification. Withdrawals remain safely disabled.', 503);
    }
    const balanceUnits = exactUnits(ledger.balanceUnits, 'balanceUnits');
    const reservedUnits = exactUnits(ledger.reservedWithdrawalUnits || '0', 'reservedWithdrawalUnits');
    const destination = normalizeAddress(ledger.externalBscAddress);
    if (destinationAddress && normalizeAddress(destinationAddress) !== destination) {
      reject('DESTINATION_MISMATCH', 'Withdrawals can only go to the wallet currently registered on your FundB account.', 409);
    }

    const eligibility = evaluateRequest({
      requestedAmount: amountUnits,
      ledgerBalance: balanceUnits,
      reservedBalance: reservedUnits.toString(),
      consecutiveDays: Number(ledger.consecutiveDays),
      lastClaimAt: ledger.lastClaimAt || null,
      lastWeeklyWithdrawalAt: ledger.lastWeeklyWithdrawalAt || null,
      now: timestamp
    });
    if (!eligibility.accepted) {
      const messages = {
        MINING_STREAK_INCOMPLETE: 'Complete seven consecutive days of active main FundB mining before requesting a withdrawal.',
        MINING_STREAK_STALE: 'Your latest main-mining claim is outside the 24-hour continuation window. Resume and complete a fresh seven-day mining streak before requesting a withdrawal.',
        WEEKLY_WITHDRAWAL_COOLDOWN: 'Your next weekly withdrawal is not available yet.',
        WITHDRAWAL_BELOW_MINIMUM: 'The minimum withdrawal request is 21 FUNDB.',
        WITHDRAWAL_ABOVE_WEEKLY_MAXIMUM: 'The maximum withdrawal request is 105 FUNDB.',
        INSUFFICIENT_AVAILABLE_BALANCE: 'Your available FUNDB balance is not enough for this request.'
      };
      reject(eligibility.code, messages[eligibility.code] || 'This withdrawal request is not eligible.', 409);
    }

    if (ledger.activeWithdrawalRequestId) {
      reject('WITHDRAWAL_ALREADY_PENDING', 'You already have a withdrawal request being processed.', 409);
    }

    const treasury = await tx.getTreasuryControl(TREASURY_ROW_ID);
    if (!treasury || treasury.featureEnabled !== true) {
      reject('WITHDRAWALS_NOT_ENABLED', 'FundB withdrawals are not enabled yet. Your mining balance is unchanged.', 503);
    }

    const allocation = exactUnits(treasury.allocationUnits, 'allocationUnits');
    const paid = exactUnits(treasury.paidUnits || '0', 'paidUnits');
    const reserved = exactUnits(treasury.reservedUnits || '0', 'reservedUnits');
    const dailyCap = exactUnits(treasury.dailyCapUnits, 'dailyCapUnits');
    const weeklyCap = exactUnits(treasury.weeklyCapUnits, 'weeklyCapUnits');
    const dailyPaid = sameWindow(treasury.dailyWindowStart, windows.dailyWindowStart)
      ? exactUnits(treasury.dailyPaidUnits || '0', 'dailyPaidUnits') : 0n;
    // Carry unresolved reservations across calendar boundaries. Resetting them
    // would let a queued request stop counting against the cap while still held.
    const dailyReserved = exactUnits(treasury.dailyReservedUnits || '0', 'dailyReservedUnits');
    const weeklyPaid = sameWindow(treasury.weeklyWindowStart, windows.weeklyWindowStart)
      ? exactUnits(treasury.weeklyPaidUnits || '0', 'weeklyPaidUnits') : 0n;
    const weeklyReserved = exactUnits(treasury.weeklyReservedUnits || '0', 'weeklyReservedUnits');

    if (paid + reserved + amountUnits > allocation) reject('PAYOUT_ALLOCATION_EXCEEDED', 'The available FundB payout allocation is currently reserved.', 409);
    if (dailyPaid + dailyReserved + amountUnits > dailyCap) reject('DAILY_PAYOUT_LIMIT_REACHED', 'The daily FundB payout limit has been reached.', 409);
    if (weeklyPaid + weeklyReserved + amountUnits > weeklyCap) reject('WEEKLY_PAYOUT_LIMIT_REACHED', 'The weekly FundB payout limit has been reached.', 409);

    const requestId = crypto.randomUUID();
    const auditId = crypto.randomUUID();
    const nextLedger = {
      reservedWithdrawalUnits: (reservedUnits + amountUnits).toString(),
      activeWithdrawalRequestId: requestId
    };
    const nextTreasury = {
      reservedUnits: (reserved + amountUnits).toString(),
      dailyWindowStart: windows.dailyWindowStart,
      dailyPaidUnits: dailyPaid.toString(),
      dailyReservedUnits: (dailyReserved + amountUnits).toString(),
      weeklyWindowStart: windows.weeklyWindowStart,
      weeklyPaidUnits: weeklyPaid.toString(),
      weeklyReservedUnits: (weeklyReserved + amountUnits).toString(),
      updatedAt: createdAt
    };
    const request = {
      userId,
      destinationAddress: destination,
      amount: Number(formatUnits(amountUnits)), // Legacy display compatibility only; amountUnits is authoritative.
      amountUnits: amountUnits.toString(),
      status: STATUS.PENDING, // Legacy-compatible status column (20-character limit).
      statusCode: STATUS.PENDING, // Extended lifecycle status column.
      idempotencyKey: keyHash,
      chainId: CHAIN_ID,
      tokenContract: TOKEN_CONTRACT,
      createdAt,
      updatedAt: createdAt
    };
    const audit = {
      userId,
      eventType: 'WITHDRAWAL_REQUESTED',
      amount: Number(formatUnits(amountUnits)), // Legacy display compatibility only.
      withdrawalRequestId: requestId,
      amountUnits: amountUnits.toString(),
      eventDetails: JSON.stringify({ requestId, chainId: CHAIN_ID, tokenContract: TOKEN_CONTRACT }),
      timestamp: createdAt
    };

    // All four writes are committed together; the adapter must reject stale
    // ledger/treasury versions rather than allowing lost-update reservations.
    await tx.updateLedger(userId, nextLedger);
    await tx.updateTreasury(TREASURY_ROW_ID, nextTreasury);
    await tx.createWithdrawalRequest(requestId, request);
    await tx.createWithdrawalAudit(auditId, audit);

    return {
      created: true,
      request: { $id: requestId, ...request },
      reservedBalanceUnits: nextLedger.reservedWithdrawalUnits,
      availableBalanceUnits: (balanceUnits - reservedUnits - amountUnits).toString()
    };
  });
}

module.exports = {
  CHAIN_ID, TOKEN_CONTRACT, TREASURY_ROW_ID,
  createWithdrawalRequest, validateIdempotencyKey, utcWindows
};
