'use strict';

const crypto = require('node:crypto');
const rules = require('./withdrawal-rules');
const { issueReservedWithdrawalTicket } = require('./withdrawal-execution-ticket');
const { verifyTransferReceipt } = require('./turnkey-withdrawal-receipt');
const { settleWithdrawal } = require('./withdrawal-settlement');

function fail(code, message, statusCode = 409) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  throw error;
}
function rowsPath(databaseId, tableId) {
  return '/tablesdb/' + encodeURIComponent(databaseId) + '/tables/' +
    encodeURIComponent(tableId) + '/rows';
}
function qs(queries) {
  return queries.map(q => 'queries[]=' + encodeURIComponent(JSON.stringify(q))).join('&');
}
function statusRowId(requestId) {
  return crypto.createHash('sha256').update('fundb-withdrawal-submitted:' + requestId).digest('hex').slice(0, 32);
}
function leaseId(statusId) {
  const hex = crypto.createHash('sha256').update('fundb-turnkey-status:' + statusId).digest('hex').slice(0, 32);
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' +
    hex.slice(16, 20) + '-' + hex.slice(20);
}
async function transact(request, headers, operations) {
  const tx = await request('/tablesdb/transactions', 'POST', headers, { ttl: 60 });
  if (!tx.$id) fail('WITHDRAWAL_TRANSACTION_UNAVAILABLE', 'A secure withdrawal execution transaction could not be started.', 503);
  try {
    await request('/tablesdb/transactions/' + encodeURIComponent(tx.$id) + '/operations',
      'POST', headers, { operations });
    await request('/tablesdb/transactions/' + encodeURIComponent(tx.$id), 'PATCH', headers, { commit: true });
  } catch (error) {
    try { await request('/tablesdb/transactions/' + encodeURIComponent(tx.$id), 'PATCH', headers, { rollback: true }); } catch (_) {}
    throw error;
  }
}
async function readSubmissionAudit({ request, databaseId, headers, tableIds, requestId, userId }) {
  const id = statusRowId(requestId);
  const row = await request(rowsPath(databaseId, tableIds.audit) + '/' + id, 'GET', headers).catch(() => null);
  if (!row || row.eventType !== 'WITHDRAWAL_SUBMITTED' ||
      String(row.withdrawalRequestId || '') !== requestId ||
      String(row.userId || '') !== userId) return null;
  let details;
  try { details = JSON.parse(String(row.eventDetails || '{}')); } catch { fail('WITHDRAWAL_SUBMISSION_AUDIT_INVALID', 'The Turnkey submission audit record is unreadable.', 503); }
  if (!/^[A-Za-z0-9_-]{8,256}$/.test(String(details.sendTransactionStatusId || ''))) {
    fail('WITHDRAWAL_SUBMISSION_AUDIT_INVALID', 'The Turnkey submission identifier is missing from the audit record.', 503);
  }
  return { row, details, sendTransactionStatusId: details.sendTransactionStatusId };
}
async function recordSubmission({ request, databaseId, headers, tableIds, requestId, userId, amountRaw, sendTransactionStatusId, transactionHash = '', now = new Date() }) {
  if (!/^[A-Za-z0-9_-]{8,256}$/.test(String(sendTransactionStatusId || ''))) {
    fail('TURNKEY_STATUS_ID_INVALID', 'Turnkey did not return a valid submission identifier.', 502);
  }
  if (transactionHash && !/^0x[a-fA-F0-9]{64}$/.test(transactionHash)) fail('TURNKEY_TRANSACTION_HASH_INVALID', 'Turnkey returned an invalid transaction hash.', 502);
  const withdrawalsPath = rowsPath(databaseId, tableIds.withdrawals);
  const auditPath = rowsPath(databaseId, tableIds.audit);
  const [withdrawal, existingAudit] = await Promise.all([
    request(withdrawalsPath + '/' + requestId, 'GET', headers),
    request(auditPath + '/' + statusRowId(requestId), 'GET', headers).catch(() => null)
  ]);
  if (!withdrawal || String(withdrawal.userId || '') !== userId ||
      String(withdrawal.amountUnits || '') !== String(amountRaw)) {
    fail('WITHDRAWAL_OWNER_OR_AMOUNT_MISMATCH', 'The submitted withdrawal no longer matches the authenticated owner and reserved amount.', 409);
  }
  if (existingAudit) {
    const saved = await readSubmissionAudit({ request, databaseId, headers, tableIds, requestId, userId });
    if (!saved || saved.sendTransactionStatusId !== sendTransactionStatusId) {
      fail('WITHDRAWAL_SUBMISSION_AUDIT_CONFLICT', 'A different Turnkey submission is already recorded for this withdrawal.', 409);
    }
    if (transactionHash && saved.row.txHash && String(saved.row.txHash).toLowerCase() !== transactionHash.toLowerCase()) {
      fail('WITHDRAWAL_TRANSACTION_HASH_CONFLICT', 'A different transaction hash is already recorded for this withdrawal.', 409);
    }
    if (transactionHash && !saved.row.txHash) {
      const nowIso = new Date(now).toISOString();
      const eventDetails = JSON.stringify({ ...saved.details, transactionHash });
      await transact(request, headers, [
        { action: 'update', databaseId, tableId: tableIds.withdrawals, rowId: requestId,
          data: { bscTestnetTxHash: transactionHash, broadcastAt: nowIso, updatedAt: nowIso } },
        { action: 'update', databaseId, tableId: tableIds.audit, rowId: statusRowId(requestId),
          data: { txHash: transactionHash, eventDetails, timestamp: nowIso } }
      ]);
    }
    return { ok: true, idempotent: true, status: 'PROCESSING', requestId };
  }
  const currentStatus = String(withdrawal.statusCode || withdrawal.status || '').toUpperCase();
  if (!['PENDING', 'PROCESSING'].includes(currentStatus)) {
    fail('WITHDRAWAL_NOT_PENDING', 'Only a pending withdrawal can be marked as submitted.', 409);
  }
  const nowIso = new Date(now).toISOString();
  const eventDetails = JSON.stringify({ sendTransactionStatusId, chainId: rules.CHAIN_ID,
    tokenContract: rules.CONTRACT_ADDRESS, sender: '0xd4b30732782754f64e52def847586cffdfb7f115' });
  const operations = [
    { action: 'update', databaseId, tableId: tableIds.withdrawals, rowId: requestId,
      data: { status: 'PROCESSING', statusCode: 'PROCESSING', updatedAt: nowIso,
        ...(transactionHash ? { bscTestnetTxHash: transactionHash, broadcastAt: nowIso } : {}),
        processingLeaseId: leaseId(sendTransactionStatusId) } },
    { action: 'create', databaseId, tableId: tableIds.audit, rowId: statusRowId(requestId),
      data: { userId, eventType: 'WITHDRAWAL_SUBMITTED', withdrawalRequestId: requestId,
        amount: Number(rules.formatTokenAmount(amountRaw)), amountUnits: String(amountRaw),
        txHash: transactionHash || '', eventDetails, timestamp: nowIso } }
  ];
  try { await transact(request, headers, operations); }
  catch (error) {
    const saved = await readSubmissionAudit({ request, databaseId, headers, tableIds, requestId, userId }).catch(() => null);
    const latest = await request(withdrawalsPath + '/' + requestId, 'GET', headers).catch(() => null);
    if (saved && saved.sendTransactionStatusId === sendTransactionStatusId &&
        String(latest && (latest.statusCode || latest.status) || '').toUpperCase() === 'PROCESSING') {
      return { ok: true, idempotent: true, status: 'PROCESSING', requestId };
    }
    throw error;
  }
  return { ok: true, idempotent: false, status: 'PROCESSING', requestId };
}
async function callWorker(workerUrl, path, body, fetchImpl) {
  if (typeof workerUrl !== 'string' || !/^https:\/\//.test(workerUrl)) fail('WITHDRAWAL_WORKER_NOT_CONFIGURED', 'The staging Turnkey Worker URL is not configured.', 503);
  const response = await fetchImpl(workerUrl.replace(/\/+$/, '') + path, {
    method: 'POST', headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || data.ok !== true) {
    const code = data && typeof data.error === 'string' ? data.error : 'WITHDRAWAL_WORKER_REJECTED';
    fail(code, 'The staging withdrawal execution service did not accept the request.', response.status || 503);
  }
  return data;
}

async function submitReservedWithdrawal({
  requestId, userId, request, databaseId, headers, tableIds, secret,
  workerUrl, fetchImpl = fetch, now = new Date()
}) {
  const ticket = await issueReservedWithdrawalTicket({
    requestId, userId, request, databaseId,
    withdrawalsTableId: tableIds.withdrawals, secret, now: new Date(now).getTime()
  });
  const result = await callWorker(workerUrl, '/withdrawal/execute', { ticket: ticket.ticket }, fetchImpl);
  await recordSubmission({
    request, databaseId, headers, tableIds, requestId, userId,
    amountRaw: ticket.amountRaw, sendTransactionStatusId: result.sendTransactionStatusId, now
  });
  return { ok: true, submitted: true, pending: true, requestId,
    sendTransactionStatusId: result.sendTransactionStatusId, status: 'PROCESSING' };
}

async function reconcileReservedWithdrawal({
  requestId, userId, request, databaseId, headers, tableIds,
  workerUrl, fetchImpl = fetch, rpcUrls, now = new Date()
}) {
  if (!/^[a-f0-9]{32}$/.test(String(requestId || ''))) fail('INVALID_WITHDRAWAL_ID', 'A valid withdrawal request ID is required.', 400);
  const withdrawalsPath = rowsPath(databaseId, tableIds.withdrawals);
  const withdrawal = await request(withdrawalsPath + '/' + requestId, 'GET', headers);
  if (!withdrawal || String(withdrawal.userId || '') !== userId) fail('WITHDRAWAL_NOT_FOUND', 'This withdrawal request was not found.', 404);
  const currentStatus = String(withdrawal.statusCode || withdrawal.status || '').toUpperCase();
  if (['CONFIRMED', 'FAILED', 'CANCELLED'].includes(currentStatus)) {
    return { ok: true, idempotent: true, requestId, status: currentStatus, transactionHash: withdrawal.bscTestnetTxHash || null };
  }
  const provider = await callWorker(workerUrl, '/withdrawal/reconcile', { requestId }, fetchImpl);
  // No replay row means no Turnkey submission was ever claimed. Keep the existing
  // reservation PENDING and let the user submit this same request ID; never mint a new one.
  if (provider.notSubmitted === true) {
    return { ok: true, requestId, status: 'PENDING', pending: true,
      notSubmitted: true, transactionHash: null };
  }
  if (!/^[A-Za-z0-9_-]{8,256}$/.test(String(provider.sendTransactionStatusId || ''))) {
    fail('TURNKEY_STATUS_ID_INVALID', 'The replay-protected Turnkey status identifier is missing.', 502);
  }
  const audit = await readSubmissionAudit({ request, databaseId, headers, tableIds, requestId, userId });
  if (audit && audit.sendTransactionStatusId !== provider.sendTransactionStatusId) {
    fail('WITHDRAWAL_SUBMISSION_AUDIT_CONFLICT', 'Turnkey status does not match the immutable submission audit.', 409);
  }
  await recordSubmission({
    request, databaseId, headers, tableIds, requestId, userId,
    amountRaw: String(withdrawal.amountUnits || ''),
    sendTransactionStatusId: provider.sendTransactionStatusId,
    transactionHash: provider.transactionHash || '', now
  });
  if (provider.pending || !provider.terminal) {
    return { ok: true, requestId, status: 'PROCESSING', pending: true,
      sendTransactionStatusId: provider.sendTransactionStatusId };
  }
  if (provider.providerTerminalFailure === true && provider.status === 'FAILED' && !provider.transactionHash) {
    const proof = { providerTerminalFailure: true, status: 'FAILED', requestId,
      sendTransactionStatusId: provider.sendTransactionStatusId };
    const settled = await settleWithdrawal({ requestId, outcome: 'FAILED', proof,
      request, databaseId, headers, tableIds, now });
    return { ...settled, pending: false, transactionHash: null };
  }
  if (!provider.transactionHash || !/^0x[a-fA-F0-9]{64}$/.test(provider.transactionHash)) {
    return { ok: true, requestId, status: 'PROCESSING', pending: true,
      reason: 'TRANSACTION_HASH_NOT_AVAILABLE' };
  }
  const receipt = await verifyTransferReceipt({
    transactionHash: provider.transactionHash,
    destinationAddress: withdrawal.destinationAddress,
    amountRaw: String(withdrawal.amountUnits || ''),
    fetchImpl, rpcUrls
  });
  if (receipt.pending) {
    return { ok: true, requestId, status: 'PROCESSING', pending: true,
      transactionHash: provider.transactionHash, receiptReason: receipt.reason,
      confirmations: receipt.confirmations || 0 };
  }
  if (receipt.failed === true && receipt.verified === true) {
    const proof = { ...receipt, receiptFailed: true };
    const settled = await settleWithdrawal({ requestId, outcome: 'FAILED',
      txHash: provider.transactionHash, proof, request, databaseId, headers, tableIds, now });
    return { ...settled, pending: false, transactionHash: provider.transactionHash };
  }
  if (receipt.verified !== true) {
    fail('WITHDRAWAL_RECEIPT_NOT_VERIFIED', 'The BSC Testnet receipt does not yet prove the exact FUNDB transfer.', 409);
  }
  const settled = await settleWithdrawal({ requestId, outcome: 'CONFIRMED',
    txHash: provider.transactionHash, proof: receipt, request, databaseId, headers, tableIds, now });
  return { ...settled, pending: false, transactionHash: provider.transactionHash };
}

module.exports = { submitReservedWithdrawal, reconcileReservedWithdrawal, recordSubmission, readSubmissionAudit };
