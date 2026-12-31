'use strict';

const crypto = require('node:crypto');
const rules = require('./withdrawal-rules');
const weeklyCap = require('./withdrawal-weekly-cap');
const queue = require('./withdrawal-queue-coordinator');

const UNIT_2DP = 10n ** 16n;
const MAX_UINT256 = (1n << 256n) - 1n;
function exactUnits(value, code = 'EXACT_BALANCE_INVALID') {
  const raw = String(value == null ? '' : value);
  if (!/^\d{1,78}$/.test(raw) || BigInt(raw) > MAX_UINT256) fail(code, 'The exact FUNDB ledger balance is not valid. No withdrawal was changed.', 409);
  return BigInt(raw);
}
function requireVerifiedExactBalance(ledger) {
  if (String(ledger.balanceMigrationStatus || '').toUpperCase() !== 'VERIFIED') {
    fail('EXACT_BALANCE_MIGRATION_REQUIRED', 'The exact 18-decimal balance has not been reconciled with the mining ledger. Withdrawals remain safely disabled.', 503);
  }
  const total = exactUnits(ledger.balanceUnits);
  const reserved = exactUnits(ledger.reservedWithdrawalUnits == null ? '0' : ledger.reservedWithdrawalUnits);
  if (reserved > total) fail('EXACT_BALANCE_RESERVATION_MISMATCH', 'The reserved FUNDB amount exceeds the exact ledger balance.', 409);
  const legacy = toLedgerRaw(ledger.testnetBalance);
  if (total % UNIT_2DP !== 0n || reserved % UNIT_2DP !== 0n || legacy !== (total - reserved).toString()) {
    fail('EXACT_BALANCE_LEGACY_MISMATCH', 'The exact balance and legacy mining balance do not reconcile. No withdrawal was changed.', 409);
  }
  return { total, reserved, available: total - reserved };
}
const COOLDOWN_MS = rules.WITHDRAWAL_COOLDOWN_HOURS * 60 * 60 * 1000;

function fail(code, message, statusCode = 400) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  throw error;
}
function rowsPath(databaseId, tableId) {
  return '/tablesdb/' + encodeURIComponent(databaseId) + '/tables/' +
    encodeURIComponent(tableId) + '/rows';
}
function queryString(queries) {
  return queries.map(q => 'queries[]=' + encodeURIComponent(JSON.stringify(q))).join('&');
}
function toLedgerRaw(value) {
  const balance = Number(value);
  if (!Number.isFinite(balance) || balance < 0 ||
      Math.abs(balance * 100 - Math.round(balance * 100)) > 1e-7) {
    fail('INVALID_MINING_BALANCE_PRECISION',
      'The saved mining balance is not safely representable using the current ledger format. No withdrawal was reserved.', 409);
  }
  return (BigInt(Math.round(balance * 100)) * UNIT_2DP).toString();
}
function toLedgerNumber(raw) {
  const value = BigInt(raw);
  if (value % UNIT_2DP !== 0n) fail('UNSUPPORTED_LEDGER_PRECISION', 'The current mining ledger supports two decimal places only.', 409);
  const cents = value / UNIT_2DP;
  const number = Number(cents) / 100;
  if (!Number.isFinite(number) || BigInt(Math.round(number * 100)) !== cents) {
    fail('LEDGER_BALANCE_OUT_OF_RANGE', 'The mining balance is outside the supported safe range.', 409);
  }
  return number;
}
function verifyIdempotencyKey(value) {
  const key = String(value || '').trim();
  if (!/^[A-Za-z0-9._:-]{16,128}$/.test(key)) {
    fail('INVALID_IDEMPOTENCY_KEY', 'A unique request key between 16 and 128 safe characters is required.');
  }
  return key;
}
async function readRow(request, path, headers, rowId) {
  try { return await request(path + '/' + encodeURIComponent(rowId), 'GET', headers); }
  catch (error) {
    if (Number(error && error.statusCode) === 404 || error && error.type === 'row_not_found') return null;
    throw error;
  }
}
async function listRows(request, path, headers, attribute, value) {
  const result = await request(path + '?' + queryString([
    { method: 'equal', attribute, values: [value] },
    { method: 'limit', values: [100] }
  ]), 'GET', headers);
  const rows = result.rows || [];
  if (Number(result.total) > 100 || rows.some(row => String(row[attribute] || '') !== String(value))) {
    fail('WITHDRAWAL_QUERY_SCOPE_UNSAFE', 'The withdrawal records could not be safely scoped to this account.', 503);
  }
  return rows;
}
async function transact(request, headers, operations) {
  const tx = await request('/tablesdb/transactions', 'POST', headers, { ttl: 60 });
  if (!tx.$id) fail('WITHDRAWAL_TRANSACTION_UNAVAILABLE', 'A secure withdrawal reservation could not be started.', 503);
  try {
    await request('/tablesdb/transactions/' + encodeURIComponent(tx.$id) + '/operations',
      'POST', headers, { operations });
    await request('/tablesdb/transactions/' + encodeURIComponent(tx.$id),
      'PATCH', headers, { commit: true });
  } catch (error) {
    try {
      await request('/tablesdb/transactions/' + encodeURIComponent(tx.$id),
        'PATCH', headers, { rollback: true });
    } catch (_) {}
    throw error;
  }
}
async function requireSchema(request, headers, databaseId, ledgerTableId, withdrawalTableId) {
  const [ledgerColumns, withdrawalColumns] = await Promise.all([
    request('/tablesdb/' + encodeURIComponent(databaseId) + '/tables/' +
      encodeURIComponent(ledgerTableId) + '/columns?limit=100', 'GET', headers),
    request('/tablesdb/' + encodeURIComponent(databaseId) + '/tables/' +
      encodeURIComponent(withdrawalTableId) + '/columns?limit=100', 'GET', headers)
  ]);
  const ledger = new Map((ledgerColumns.columns || []).map(c => [c.key, c]));
  const withdrawal = new Map((withdrawalColumns.columns || []).map(c => [c.key, c]));
  const missing = [];
  for (const key of ['userId', 'testnetBalance', 'consecutiveDays', 'lastWeeklyWithdrawalAt', 'balanceUnits', 'reservedWithdrawalUnits', 'activeWithdrawalRequestId', 'balanceMigrationStatus']) {
    if (!ledger.has(key)) missing.push('ledger.' + key);
  }
  for (const key of ['userId', 'destinationAddress', 'amount', 'status', 'bscTestnetTxHash',
    'createdAt', 'amountUnits', 'idempotencyKey', 'statusCode', 'updatedAt',
    'failureCode', 'confirmedAt', 'chainId', 'tokenContract']) {
    if (!withdrawal.has(key)) missing.push('withdrawal_requests.' + key);
  }
  const statusCode = withdrawal.get('statusCode');
  if (statusCode && Number(statusCode.size || 0) < 32) missing.push('withdrawal_requests.statusCode(size>=32)');
  if (missing.length) {
    fail('WITHDRAWAL_SCHEMA_NOT_READY',
      'Withdrawals are safely disabled until the approved staging schema migration is applied. Missing: ' +
      missing.join(', '), 503);
  }
}
function rowStatus(row) { return String(row && (row.statusCode || row.status) || '').toUpperCase(); }
function rowAmountRaw(row) { return String(row && (row.amountUnits || '') || ''); }
function requestRowMatches(row, idempotencyHash, destination, amountRaw) {
  return row && row.idempotencyKey === idempotencyHash &&
    String(row.destinationAddress || '').toLowerCase() === destination.toLowerCase() &&
    rowAmountRaw(row) === amountRaw;
}
async function handleWithdrawalAction({ action, userId, body, request, databaseId, headers, tableIds, now = new Date(), withdrawalRequestsEnabled = false }) {
  const ledgerPath = rowsPath(databaseId, tableIds.ledger);
  const withdrawalsPath = rowsPath(databaseId, tableIds.withdrawals);
  const auditPath = rowsPath(databaseId, tableIds.audit);

  if (action === 'withdrawalPreview') {
    await requireSchema(request, headers, databaseId, tableIds.ledger, tableIds.withdrawals);
    // Read-only account-scoped preview for the wallet calculator. The ledger
    // remains authoritative; pending reservations are reported separately and
    // are not subtracted a second time from the already-reserved ledger balance.
    const [ledgerRows, userWithdrawals] = await Promise.all([
      listRows(request, ledgerPath, headers, 'userId', userId),
      listRows(request, withdrawalsPath, headers, 'userId', userId)
    ]);
    if (ledgerRows.length !== 1) {
      fail('MINING_LEDGER_NOT_UNIQUE', 'Exactly one mining ledger is required before withdrawal eligibility can be checked.', 409);
    }
    const ledger = ledgerRows[0];
    let exact;
    try { exact = requireVerifiedExactBalance(ledger); }
    catch (error) {
      if (error.code === 'EXACT_BALANCE_MIGRATION_REQUIRED') {
        const safeMigrationAvailable = userWithdrawals.length === 0 &&
          exactUnits(ledger.reservedWithdrawalUnits == null ? '0' : ledger.reservedWithdrawalUnits) === 0n &&
          !String(ledger.activeWithdrawalRequestId || '');
        const legacyRaw = safeMigrationAvailable ? toLedgerRaw(ledger.testnetBalance) : '0';
        const legacyAvailable = BigInt(legacyRaw);
        const days = Math.max(0, Math.min(rules.REQUIRED_CONSECUTIVE_MINING_DAYS, Math.floor(Number(ledger.consecutiveDays || 0))));
        const nowMs = new Date(now).getTime();
        const previousMs = ledger.lastWeeklyWithdrawalAt ? new Date(ledger.lastWeeklyWithdrawalAt).getTime() : null;
        const nextWithdrawalAt = previousMs === null || !Number.isFinite(previousMs)
          ? null : new Date(previousMs + COOLDOWN_MS).toISOString();
        const cooldownActive = previousMs !== null &&
          (!Number.isFinite(previousMs) || previousMs > nowMs || nowMs - previousMs < COOLDOWN_MS);
        const policyReasons = [];
        if (!safeMigrationAvailable) policyReasons.push('EXACT_BALANCE_HISTORY_REVIEW_REQUIRED');
        if (days < rules.REQUIRED_CONSECUTIVE_MINING_DAYS) policyReasons.push('SEVEN_DAY_MINING_STREAK_REQUIRED');
        if (legacyAvailable < rules.MIN_WITHDRAWAL) policyReasons.push('WITHDRAWAL_BELOW_MINIMUM');
        if (cooldownActive) policyReasons.push('WEEKLY_WITHDRAWAL_COOLDOWN');
        return {
          ok: true, readOnly: true, withdrawalEnabled: withdrawalRequestsEnabled === true,
          policyEligible: policyReasons.length === 0, policyReasons,
          migrationStatus: 'UNVERIFIED', safeMigrationAvailable,
          confirmedLedgerBalance: rules.formatTokenAmount(legacyRaw),
          availableWithdrawalBalance: rules.formatTokenAmount(legacyRaw),
          pendingWithdrawalAmount: '0', confirmedOnChainDistributedAmount: '0',
          failedOrCancelledWithdrawalAmount: '0', consecutiveQualifyingDays: days,
          requiredQualifyingDays: rules.REQUIRED_CONSECUTIVE_MINING_DAYS,
          minimumWithdrawal: rules.formatTokenAmount(rules.MIN_WITHDRAWAL),
          maximumWithdrawal: rules.formatTokenAmount(rules.MAX_WITHDRAWAL),
          cooldownHours: rules.WITHDRAWAL_COOLDOWN_HOURS, nextWithdrawalAt, cooldownActive,
          pendingWithdrawalCount: userWithdrawals.length,
          sponsorStatus: 'HANDLED_SEPARATELY',
          message: 'The existing ledger can be migrated atomically with the first withdrawal only when no previous withdrawal history or reservation exists.'
        };
      }
      throw error;
    }
    const balanceRaw = exact.available.toString();
    const statusOf = rowStatus;
    const sumRows = rows => rows.reduce((total, row) => {
      const raw = rowAmountRaw(row);
      if (!/^[0-9]+$/.test(raw)) fail('WITHDRAWAL_HISTORY_INVALID', 'Withdrawal history could not be safely reconciled.', 503);
      return total + BigInt(raw);
    }, 0n);
    const pendingRows = userWithdrawals.filter(row =>
      ['QUEUED', 'PENDING', 'PENDING_SPONSOR_FUNDS', 'PROCESSING'].includes(statusOf(row)));
    const confirmedRows = userWithdrawals.filter(row => statusOf(row) === 'CONFIRMED');
    const failedRows = userWithdrawals.filter(row => ['FAILED', 'CANCELLED'].includes(statusOf(row)));
    if (pendingRows.some(row => !(row.createdAt || row.reservedAt))) {
      fail('WITHDRAWAL_RESERVATION_UNVERIFIED', 'A pending withdrawal has no verified reservation timestamp. The balance preview is unavailable until reconciliation.', 503);
    }
    const pendingRaw = sumRows(pendingRows);
    const confirmedLedgerRaw = BigInt(balanceRaw) + pendingRaw;
    const confirmedRaw = sumRows(confirmedRows);
    const failedRaw = sumRows(failedRows);
    const weeklyUsage = weeklyCap.rollingWeeklyUsage(userWithdrawals, now);
    const days = Math.max(0, Math.min(rules.REQUIRED_CONSECUTIVE_MINING_DAYS, Math.floor(Number(ledger.consecutiveDays || 0))));
    const nowMs = new Date(now).getTime();
    const previousMs = ledger.lastWeeklyWithdrawalAt ? new Date(ledger.lastWeeklyWithdrawalAt).getTime() : null;
    const cooldownMs = COOLDOWN_MS;
    const nextWithdrawalAt = previousMs === null || !Number.isFinite(previousMs)
      ? null : new Date(previousMs + cooldownMs).toISOString();
    const cooldownActive = previousMs !== null &&
      (!Number.isFinite(previousMs) || previousMs > nowMs || nowMs - previousMs < cooldownMs);
    const available = exact.available;
    const policyReasons = [];
    if (days < rules.REQUIRED_CONSECUTIVE_MINING_DAYS) policyReasons.push('SEVEN_DAY_MINING_STREAK_REQUIRED');
    if (available < rules.MIN_WITHDRAWAL) policyReasons.push('WITHDRAWAL_BELOW_MINIMUM');
    if (cooldownActive) policyReasons.push('WEEKLY_WITHDRAWAL_COOLDOWN');
    if (pendingRows.length) policyReasons.push('WITHDRAWAL_ALREADY_PENDING');
    if (weeklyUsage.remainingUnits < rules.MIN_WITHDRAWAL) policyReasons.push('WEEKLY_WITHDRAWAL_LIMIT_REACHED');
    return {
      ok: true,
      readOnly: true,
      withdrawalEnabled: withdrawalRequestsEnabled === true,
      policyEligible: policyReasons.length === 0,
      policyReasons,
      confirmedLedgerBalance: rules.formatTokenAmount(confirmedLedgerRaw),
      availableWithdrawalBalance: rules.formatTokenAmount(balanceRaw),
      pendingWithdrawalAmount: rules.formatTokenAmount(pendingRaw),
      confirmedOnChainDistributedAmount: rules.formatTokenAmount(confirmedRaw),
      failedOrCancelledWithdrawalAmount: rules.formatTokenAmount(failedRaw),
      consecutiveQualifyingDays: days,
      requiredQualifyingDays: rules.REQUIRED_CONSECUTIVE_MINING_DAYS,
      minimumWithdrawal: rules.formatTokenAmount(rules.MIN_WITHDRAWAL),
      maximumWithdrawal: rules.formatTokenAmount(rules.MAX_WITHDRAWAL),
      cooldownHours: rules.WITHDRAWAL_COOLDOWN_HOURS,
      weeklyWithdrawalMaximum: rules.formatTokenAmount(weeklyCap.MAX_WEEKLY_UNITS),
      weeklyWithdrawalUsed: rules.formatTokenAmount(weeklyUsage.usedUnits),
      weeklyWithdrawalRemaining: rules.formatTokenAmount(weeklyUsage.remainingUnits),
      weeklyWindowStart: weeklyUsage.windowStart,
      nextWithdrawalAt,
      cooldownActive,
      pendingWithdrawalCount: pendingRows.length,
      pendingWithdrawalRequestId: pendingRows.length === 1 ? String(pendingRows[0].$id || '') : '',
      pendingWithdrawalRequestAmount: pendingRows.length === 1 ? rules.formatTokenAmount(rowAmountRaw(pendingRows[0])) : '',
      pendingWithdrawalRequestStatus: pendingRows.length === 1 ? rowStatus(pendingRows[0]) : '',
      pendingWithdrawalDestination: pendingRows.length === 1 ? String(pendingRows[0].destinationAddress || '') : '',
      sponsorStatus: 'HANDLED_SEPARATELY',
      message: 'This is a read-only eligibility preview. Withdrawal submission remains disabled until the separate sponsored-distributor flow is verified.'
    };
  }

  if (action === 'withdrawalStatus') {
    const requestId = String(body.requestId || '').trim();
    if (!/^[a-f0-9]{32}$/.test(requestId)) fail('INVALID_WITHDRAWAL_ID', 'A valid withdrawal request ID is required.');
    const row = await readRow(request, withdrawalsPath, headers, requestId);
    if (!row || String(row.userId || '') !== userId) fail('WITHDRAWAL_NOT_FOUND', 'This withdrawal request was not found.', 404);
    return {
      ok: true, requestId, status: rowStatus(row),
      amount: rules.formatTokenAmount(rowAmountRaw(row) || '0'), amountRaw: rowAmountRaw(row), destinationAddress: String(row.destinationAddress || ''),
      transactionHash: row.bscTestnetTxHash || null,
      createdAt: row.createdAt || null, updatedAt: row.updatedAt || null
    };
  }
  if (action !== 'withdrawalRequest') fail('UNSUPPORTED_ACTION', 'This withdrawal action is not available.');
  if (withdrawalRequestsEnabled !== true) {
    fail('WITHDRAWALS_DISABLED', 'Withdrawal requests remain disabled until the Turnkey signer and project-funded gas sponsor are fully verified. No balance was reserved.', 503);
  }
  await requireSchema(request, headers, databaseId, tableIds.ledger, tableIds.withdrawals);

  const idempotencyKey = verifyIdempotencyKey(body.idempotencyKey);
  const idempotencyHash = crypto.createHash('sha256').update(idempotencyKey).digest('hex');
  const requestId = crypto.createHash('sha256').update(userId + ':withdrawal:' + idempotencyKey).digest('hex').slice(0, 32);
  const destination = rules.normalizeAddress(body.destinationAddress);
  const amountRaw = rules.parseTokenAmount(body.amount).toString();
  if (BigInt(amountRaw) % UNIT_2DP !== 0n) {
    fail('UNSUPPORTED_LEDGER_PRECISION', 'Until the mining ledger is migrated to exact 18-decimal storage, withdrawal amounts must use at most two decimal places.');
  }

  const existingById = await readRow(request, withdrawalsPath, headers, requestId);
  if (existingById) {
    if (!requestRowMatches(existingById, idempotencyHash, destination, amountRaw)) {
      fail('IDEMPOTENCY_KEY_REUSED', 'This request key was already used for a different withdrawal.', 409);
    }
    return { ok: true, created: false, idempotent: true, requestId, status: rowStatus(existingById), amount: rules.formatTokenAmount(amountRaw), amountRaw };
  }

  // Drain older FIFO entries before admitting this request. If an older request
  // remains at the head of the queue, this new request must join behind it.
  await queue.promote({ request, headers, databaseId, withdrawalsTableId: tableIds.withdrawals, now });
  const [ledgerRows, userWithdrawals, treasuryRow, queuedAhead] = await Promise.all([
    listRows(request, ledgerPath, headers, 'userId', userId),
    listRows(request, withdrawalsPath, headers, 'userId', userId),
    queue.readTreasury(request, headers, databaseId),
    queue.queuedRows(request, headers, databaseId, tableIds.withdrawals, 1)
  ]);
  if (ledgerRows.length !== 1) fail('MINING_LEDGER_NOT_UNIQUE', 'Exactly one mining ledger is required before withdrawal. No balance was changed.', 409);
  const ledger = ledgerRows[0];
  const hasPending = userWithdrawals.some(row =>
    ['QUEUED', 'PENDING', 'PENDING_SPONSOR_FUNDS', 'PROCESSING'].includes(rowStatus(row)));
  let exact;
  let migrateExactBalance = false;
  try { exact = requireVerifiedExactBalance(ledger); }
  catch (migrationError) {
    if (migrationError.code !== 'EXACT_BALANCE_MIGRATION_REQUIRED') throw migrationError;
    const existingReserved = exactUnits(ledger.reservedWithdrawalUnits == null ? '0' : ledger.reservedWithdrawalUnits);
    if (userWithdrawals.length !== 0 || existingReserved !== 0n || String(ledger.activeWithdrawalRequestId || '')) {
      fail('EXACT_BALANCE_HISTORY_REVIEW_REQUIRED', 'Existing withdrawal history or reservations prevent automatic balance migration. No balance was changed; this account requires manual reconciliation.', 409);
    }
    const legacyUnits = BigInt(toLedgerRaw(ledger.testnetBalance));
    if (ledger.balanceUnits != null && String(ledger.balanceUnits) !== '' && exactUnits(ledger.balanceUnits) !== legacyUnits) {
      fail('EXACT_BALANCE_LEGACY_MISMATCH', 'The stored exact balance does not match the mining ledger. No balance was changed.', 409);
    }
    exact = { total: legacyUnits, reserved: 0n, available: legacyUnits };
    migrateExactBalance = true;
  }
  if (exact.reserved !== 0n || String(ledger.activeWithdrawalRequestId || '')) {
    fail('WITHDRAWAL_RESERVATION_MISMATCH', 'An existing exact-balance reservation must be reconciled before another withdrawal.', 409);
  }
  const balanceRaw = exact.available.toString();
  if (hasPending) fail('WITHDRAWAL_ALREADY_PENDING', 'You already have a withdrawal being processed.', 409);
  const weeklyDecision = weeklyCap.validateWeeklyLimit(userWithdrawals, amountRaw, now);
  if (!weeklyDecision.eligible) {
    fail('WITHDRAWAL_ABOVE_WEEKLY_MAXIMUM', 'The maximum total withdrawal is 105 FUNDB per user in any rolling seven-day period.', 409);
  }
  const decision = rules.validateWithdrawal({
    amount: String(body.amount), balanceRaw,
    consecutiveDays: Number(ledger.consecutiveDays || 0),
    lastWeeklyWithdrawalAt: ledger.lastWeeklyWithdrawalAt || null,
    now, hasPending
  });
  if (!decision.eligible) {
    const messages = {
      WITHDRAWAL_ALREADY_PENDING: 'You already have a withdrawal being processed.',
      SEVEN_DAY_MINING_STREAK_REQUIRED: 'Complete seven uninterrupted days of main FundB mining first.',
      WEEKLY_WITHDRAWAL_COOLDOWN: 'A full seven-day interval is required between confirmed withdrawals.',
      WITHDRAWAL_BELOW_MINIMUM: 'The minimum weekly withdrawal is 21 FUNDB.',
      WITHDRAWAL_ABOVE_WEEKLY_MAXIMUM: 'The maximum total withdrawal is 105 FUNDB per user in any rolling seven-day period.',
      INSUFFICIENT_AVAILABLE_BALANCE: 'Your available mining balance is not sufficient.'
    };
    fail(decision.code, messages[decision.code] || 'This withdrawal is not eligible.', 409);
  }

  const amountNumber = Number(rules.formatTokenAmount(amountRaw));
  const nextBalance = toLedgerNumber(decision.nextAvailableRaw);
  const nowIso = new Date(now).toISOString();
  const treasurySnapshot = queue.snapshot(treasuryRow, now);
  const treasuryDecision = queue.reserve(treasurySnapshot, amountRaw);
  // Never let a new arrival jump ahead of an older queued request, even if
  // the new request would fit in the remaining treasury capacity.
  if (queuedAhead.length && treasuryDecision.ok) {
    treasuryDecision.ok = false;
    treasuryDecision.status = 'QUEUED';
    treasuryDecision.data.reservedUnits = treasurySnapshot.reserved.toString();
    treasuryDecision.data.dailyReservedUnits = treasurySnapshot.dailyReserved.toString();
    treasuryDecision.data.weeklyReservedUnits = treasurySnapshot.weeklyReserved.toString();
  }
  const operations = [
    { action: 'update', databaseId, tableId: tableIds.ledger, rowId: ledger.$id,
      data: { testnetBalance: nextBalance, balanceUnits: exact.total.toString(), reservedWithdrawalUnits: amountRaw, activeWithdrawalRequestId: requestId, ...(migrateExactBalance ? { balanceMigrationStatus: 'VERIFIED' } : {}) } },
    { action: 'create', databaseId, tableId: tableIds.withdrawals, rowId: requestId,
      data: {
        userId, destinationAddress: destination, amount: amountNumber,
        amountUnits: amountRaw, idempotencyKey: idempotencyHash,
        status: 'PENDING', statusCode: treasuryDecision.status, bscTestnetTxHash: '',
        createdAt: nowIso, updatedAt: nowIso, failureCode: '',
        chainId: rules.CHAIN_ID, tokenContract: rules.CONTRACT_ADDRESS
      } },
    { action: 'update', databaseId, tableId: queue.TABLE, rowId: queue.ROW, data: treasuryDecision.data },
    { action: 'create', databaseId, tableId: tableIds.audit,
      rowId: crypto.createHash('sha256').update('fundb-withdrawal-request:' + requestId).digest('hex').slice(0, 32),
      data: { userId, eventType: 'WITHDRAWAL_REQUESTED', amount: amountNumber, txHash: '', timestamp: nowIso } }
  ];
  try {
    await queue.transact(request, headers, operations);
  } catch (writeError) {
    // If the commit succeeded but its response was lost, only the deterministic
    // request row plus matching immutable payload can prove idempotent success.
    const saved = await readRow(request, withdrawalsPath, headers, requestId).catch(() => null);
    if (requestRowMatches(saved, idempotencyHash, destination, amountRaw) &&
        String(saved.userId || '') === userId) {
      return { ok: true, created: false, idempotent: true, requestId, status: rowStatus(saved), amount: rules.formatTokenAmount(amountRaw), amountRaw };
    }
    if (Number(writeError && writeError.statusCode) === 409 || writeError && /conflict/i.test(String(writeError.type || writeError.message || ''))) {
      fail('WITHDRAWAL_CONCURRENT_UPDATE', 'Another mining or withdrawal update occurred at the same time. Refresh your balance and retry with the same request key.', 409);
    }
    throw writeError;
  }
  return {
    ok: true, created: true, requestId, status: treasuryDecision.status,
    amount: rules.formatTokenAmount(amountRaw), amountRaw, destinationAddress: destination,
    tokenContract: rules.CONTRACT_ADDRESS, chainId: rules.CHAIN_ID,
    sponsorPayout: 'NOT_YET_SUBMITTED',
    queuePosition: treasuryDecision.status === 'QUEUED' ? 'FIFO_PENDING' : null,
    message: treasuryDecision.status === 'QUEUED'
      ? 'Your FUNDB amount is reserved in your ledger and placed in the fair first-in, first-out treasury queue. No blockchain transfer has been sent.'
      : 'Your FUNDB amount is reserved in both your ledger and the staging treasury. No blockchain transfer has been sent yet.'
  };
}

module.exports = { handleWithdrawalAction, toLedgerRaw, toLedgerNumber, requireSchema, exactUnits, requireVerifiedExactBalance };
