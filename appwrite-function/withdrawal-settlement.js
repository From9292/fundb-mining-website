'use strict';

const crypto = require('node:crypto');
const rules = require('./withdrawal-rules');
const { toLedgerNumber, requireVerifiedExactBalance } = require('./withdrawal-api');
const queue = require('./withdrawal-queue-coordinator');

function fail(code, message, statusCode = 409) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  throw error;
}
function rowsPath(databaseId, tableId) {
  return '/tablesdb/' + encodeURIComponent(databaseId) + '/tables/' + encodeURIComponent(tableId) + '/rows';
}
function qs(queries) {
  return queries.map(q => 'queries[]=' + encodeURIComponent(JSON.stringify(q))).join('&');
}
async function transact(request, headers, operations) {
  const tx = await request('/tablesdb/transactions', 'POST', headers, { ttl: 60 });
  if (!tx.$id) fail('WITHDRAWAL_TRANSACTION_UNAVAILABLE', 'A secure settlement transaction could not be started.', 503);
  try {
    await request('/tablesdb/transactions/' + encodeURIComponent(tx.$id) + '/operations',
      'POST', headers, { operations });
    await request('/tablesdb/transactions/' + encodeURIComponent(tx.$id),
      'PATCH', headers, { commit: true });
  } catch (error) {
    try { await request('/tablesdb/transactions/' + encodeURIComponent(tx.$id), 'PATCH', headers, { rollback: true }); } catch (_) {}
    throw error;
  }
}
function validTxHash(value) {
  return typeof value === 'string' && /^0x[a-fA-F0-9]{64}$/.test(value);
}

async function settleWithdrawal({ requestId, outcome, txHash = '', proof = null, request, databaseId, headers, tableIds, now = new Date() }) {
  if (!/^[a-f0-9]{32}$/.test(String(requestId || ''))) fail('INVALID_WITHDRAWAL_ID', 'A valid withdrawal request ID is required.', 400);
  if (!['CONFIRMED', 'FAILED', 'CANCELLED'].includes(outcome)) fail('INVALID_SETTLEMENT_OUTCOME', 'This settlement outcome is not allowed.', 400);
  const withdrawalsPath = rowsPath(databaseId, tableIds.withdrawals);
  const ledgerPath = rowsPath(databaseId, tableIds.ledger);
  const auditPath = rowsPath(databaseId, tableIds.audit);
  const withdrawal = await request(withdrawalsPath + '/' + encodeURIComponent(requestId), 'GET', headers);
  const currentStatus = String(withdrawal.statusCode || withdrawal.status || '').toUpperCase();
  if (['CONFIRMED', 'FAILED', 'CANCELLED'].includes(currentStatus)) {
    if (currentStatus !== outcome) fail('WITHDRAWAL_ALREADY_SETTLED', 'This withdrawal has already reached a different terminal state.', 409);
    return { ok: true, idempotent: true, requestId, status: currentStatus };
  }
  if (outcome === 'CANCELLED' && currentStatus === 'PROCESSING') {
    fail('CANNOT_CANCEL_SUBMITTED_WITHDRAWAL', 'A submitted transaction cannot be cancelled until its chain outcome is reconciled.', 409);
  }
  if (!rules.canTransition(currentStatus, outcome)) {
    fail('INVALID_WITHDRAWAL_STATE_TRANSITION', 'This withdrawal cannot move to the requested settlement state.', 409);
  }
  const userId = String(withdrawal.userId || '');
  if (!userId) fail('WITHDRAWAL_OWNER_MISSING', 'The withdrawal owner is missing; no settlement was made.', 409);
  const amountRaw = String(withdrawal.amountUnits || '');
  if (!/^\d{1,78}$/.test(amountRaw) || BigInt(amountRaw) <= 0n) fail('INVALID_WITHDRAWAL_AMOUNT', 'The saved withdrawal amount is invalid.', 409);
  const ledgerResult = await request(ledgerPath + '?' + qs([
    { method: 'equal', attribute: 'userId', values: [userId] },
    { method: 'limit', values: [2] }
  ]), 'GET', headers);
  const ledgers = ledgerResult.rows || [];
  if (ledgers.length !== 1 || String(ledgers[0].userId || '') !== userId) {
    fail('MINING_LEDGER_NOT_UNIQUE', 'Exactly one matching mining ledger is required for settlement.', 409);
  }
  const ledger = ledgers[0];
  const exact = requireVerifiedExactBalance(ledger);
  if (String(ledger.activeWithdrawalRequestId || '') !== requestId || exact.reserved !== BigInt(amountRaw)) {
    fail('WITHDRAWAL_EXACT_RESERVATION_MISMATCH', 'The exact ledger reservation does not match this withdrawal. No settlement was made.', 409);
  }
  const nowIso = new Date(now).toISOString();
  const withdrawalUpdate = {
    // The deployed legacy status column is only 20 characters; keep its value
    // within that limit while statusCode stores the complete lifecycle state.
    status: outcome.length <= 20 ? outcome : 'PENDING',
    statusCode: outcome,
    updatedAt: nowIso
  };
  const ledgerUpdate = {};
  const hasTreasuryReservation = currentStatus !== 'QUEUED';
  let treasuryUpdate = null;
  if (hasTreasuryReservation) {
    const treasuryRow = await queue.readTreasury(request, headers, databaseId);
    treasuryUpdate = queue.settlementData(queue.snapshot(treasuryRow, now), amountRaw, outcome);
  }

  if (outcome === 'CONFIRMED') {
    if (currentStatus !== 'PROCESSING' || !validTxHash(txHash) || !proof ||
        proof.verified !== true || Number(proof.chainId) !== rules.CHAIN_ID ||
        String(proof.tokenContract || '').toLowerCase() !== rules.CONTRACT_ADDRESS.toLowerCase() ||
        String(proof.destinationAddress || '').toLowerCase() !== String(withdrawal.destinationAddress || '').toLowerCase() ||
        String(proof.amountRaw || '') !== amountRaw ||
        String(proof.transactionHash || '').toLowerCase() !== txHash.toLowerCase()) {
      fail('UNVERIFIED_BLOCKCHAIN_CONFIRMATION', 'A matching confirmed transfer receipt from the selected FUNDB contract is required.', 409);
    }
    withdrawalUpdate.bscTestnetTxHash = txHash;
    withdrawalUpdate.confirmedAt = nowIso;
    const remaining = exact.total - BigInt(amountRaw);
    ledgerUpdate.balanceUnits = remaining.toString();
    ledgerUpdate.reservedWithdrawalUnits = '0';
    ledgerUpdate.activeWithdrawalRequestId = '';
    ledgerUpdate.testnetBalance = toLedgerNumber(remaining.toString());
    ledgerUpdate.lastWeeklyWithdrawalAt = nowIso;
    ledgerUpdate.consecutiveDays = 0;
  } else {
    const preSubmission = ['QUEUED', 'PENDING', 'PENDING_SPONSOR_FUNDS'].includes(currentStatus);
    const verifiedRevert = currentStatus === 'PROCESSING' && proof &&
      proof.verified === true && proof.failed === true && proof.receiptFailed === true &&
      Number(proof.chainId) === rules.CHAIN_ID &&
      String(proof.tokenContract || '').toLowerCase() === rules.CONTRACT_ADDRESS.toLowerCase() &&
      String(proof.sender || '').toLowerCase() === '0xd4b30732782754f64e52def847586cffdfb7f115' &&
      String(proof.destinationAddress || '').toLowerCase() === String(withdrawal.destinationAddress || '').toLowerCase() &&
      String(proof.amountRaw || '') === amountRaw && validTxHash(txHash) &&
      String(proof.transactionHash || '').toLowerCase() === txHash.toLowerCase();
    const verifiedProviderFailure = currentStatus === 'PROCESSING' && proof &&
      proof.providerTerminalFailure === true && proof.status === 'FAILED' &&
      proof.requestId === requestId && /^[A-Za-z0-9_-]{8,256}$/.test(String(proof.sendTransactionStatusId || ''));
    if (outcome === 'CANCELLED' && !preSubmission) {
      fail('CANNOT_CANCEL_SUBMITTED_WITHDRAWAL', 'A submitted transaction cannot be cancelled until its chain outcome is reconciled.', 409);
    }
    if (outcome === 'FAILED' && !preSubmission && !verifiedRevert && !verifiedProviderFailure) {
      fail('UNVERIFIED_WITHDRAWAL_FAILURE', 'A submitted payout can only be refunded after its failed receipt is verified.', 409);
    }
    if (verifiedRevert) withdrawalUpdate.bscTestnetTxHash = txHash;
    withdrawalUpdate.failureCode = outcome === 'CANCELLED' ? 'USER_CANCELLED_BEFORE_SUBMISSION' :
      (verifiedRevert ? 'ONCHAIN_TRANSACTION_REVERTED' : verifiedProviderFailure ? 'TURNKEY_TERMINAL_FAILURE' : 'PAYOUT_NOT_SUBMITTED');
    // The exact total balance was not debited when the request was reserved;
    // release the reservation rather than crediting the amount a second time.
    ledgerUpdate.balanceUnits = exact.total.toString();
    ledgerUpdate.reservedWithdrawalUnits = '0';
    ledgerUpdate.activeWithdrawalRequestId = '';
    ledgerUpdate.testnetBalance = toLedgerNumber(exact.total.toString());
  }

  const eventType = 'WITHDRAWAL_' + outcome;
  // One deterministic audit-row ID arbitrates every terminal outcome for this
  // request. Appwrite's unique row ID makes concurrent terminal transactions
  // mutually exclusive, preventing duplicate refunds or competing outcomes.
  const auditId = crypto.createHash('sha256')
    .update('fundb-withdrawal-settlement:' + requestId)
    .digest('hex').slice(0, 32);
  const settlementOperations = [
      { action: 'update', databaseId, tableId: tableIds.withdrawals, rowId: requestId, data: withdrawalUpdate },
      { action: 'update', databaseId, tableId: tableIds.ledger, rowId: ledger.$id, data: ledgerUpdate },
      { action: 'create', databaseId, tableId: tableIds.audit, rowId: auditId,
        data: { userId, eventType, amount: Number(rules.formatTokenAmount(amountRaw)),
          txHash: validTxHash(txHash) ? txHash : '', timestamp: nowIso } }
  ];
  if (treasuryUpdate) settlementOperations.push({
    action: 'update', databaseId, tableId: queue.TABLE, rowId: queue.ROW, data: treasuryUpdate
  });
  try {
    await transact(request, headers, settlementOperations);
  } catch (error) {
    // A competing settlement may have committed the same deterministic audit
    // row first. Re-read state before deciding whether this is a safe retry.
    const latest = await request(withdrawalsPath + '/' + encodeURIComponent(requestId), 'GET', headers).catch(() => null);
    const latestStatus = String(latest && (latest.statusCode || latest.status) || '').toUpperCase();
    if (['CONFIRMED', 'FAILED', 'CANCELLED'].includes(latestStatus)) {
      if (latestStatus === outcome) return { ok: true, idempotent: true, requestId, status: latestStatus };
      fail('WITHDRAWAL_ALREADY_SETTLED', 'A concurrent settlement already committed a different terminal state.', 409);
    }
    throw error;
  }
  let queuePromotion = { promoted: 0, pending: false };
  try {
    queuePromotion = await queue.promote({
      request, headers, databaseId, withdrawalsTableId: tableIds.withdrawals, now
    });
  } catch (_) {
    // Settlement is already durable. Leave the FIFO head queued; the next
    // admission/settlement retries promotion without replaying a payout.
    queuePromotion = { promoted: 0, pending: true };
  }
  return { ok: true, idempotent: false, requestId, status: outcome, queuePromotion };
}

module.exports = { settleWithdrawal, validTxHash };
