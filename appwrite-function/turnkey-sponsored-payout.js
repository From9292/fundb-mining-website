'use strict';

const rules = require('./withdrawal-rules');

// Staging-only Turnkey transaction-management adapter.
// It deliberately has no direct-key or raw-signing fallback.
const ALLOCATION_WALLET = '0xD4B30732782754F64E52deF847586cffDfB7F115';
const CAIP2 = 'eip155:97';
const TRANSFER_SELECTOR = '0xa9059cbb';
const UINT256_MAX = (1n << 256n) - 1n;

function payoutError(code, message, Type = Error) {
  return Object.assign(new Type(message), { code });
}

function encodeTransfer(destination, amountRaw) {
  const to = rules.normalizeAddress(destination);
  if (typeof amountRaw !== 'string' || !/^\d{1,78}$/.test(amountRaw)) {
    throw payoutError('INVALID_PAYOUT_AMOUNT', 'A positive integer token amount is required.', TypeError);
  }
  const amount = BigInt(amountRaw);
  if (amount <= 0n || amount > UINT256_MAX) {
    throw payoutError('INVALID_PAYOUT_AMOUNT', 'The token amount must fit an unsigned 256-bit integer.');
  }
  return TRANSFER_SELECTOR + to.slice(2).toLowerCase().padStart(64, '0') +
    amount.toString(16).padStart(64, '0');
}

async function submitSponsoredTransfer({
  turnkey,
  organizationId,
  from,
  destinationAddress,
  amountRaw,
  enabled = false,
  pollAttempts = 0,
  pollIntervalMs = 2000,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
}) {
  if (enabled !== true) {
    throw payoutError('SPONSORED_PAYOUTS_DISABLED', 'Staging sponsored payouts are disabled.');
  }
  if (!turnkey || typeof turnkey.ethSendTransaction !== 'function' ||
      typeof turnkey.getSendTransactionStatus !== 'function') {
    throw payoutError('TURNKEY_TRANSACTION_MANAGER_UNAVAILABLE', 'Turnkey transaction management is not configured.');
  }
  if (!organizationId || typeof organizationId !== 'string') {
    throw payoutError('TURNKEY_ORGANIZATION_REQUIRED', 'Turnkey organization is not configured.');
  }
  if (!Number.isInteger(pollAttempts) || pollAttempts < 0 || pollAttempts > 30 ||
      !Number.isInteger(pollIntervalMs) || pollIntervalMs < 0 || pollIntervalMs > 30000) {
    throw payoutError('INVALID_POLL_LIMIT', 'Invalid transaction polling configuration.', TypeError);
  }
  const sender = rules.normalizeAddress(from);
  if (sender.toLowerCase() !== ALLOCATION_WALLET.toLowerCase()) {
    throw payoutError('PAYOUT_SENDER_NOT_ALLOWED', 'Only the registered SafePal allocation wallet may fund staging payouts.');
  }
  const to = rules.CONTRACT_ADDRESS;
  const normalizedDestination = rules.normalizeAddress(destinationAddress);
  const data = encodeTransfer(normalizedDestination, amountRaw);
  const sendTransactionStatusId = await turnkey.ethSendTransaction({
    organizationId,
    transaction: {
      from: sender,
      to,
      caip2: CAIP2,
      sponsor: true,
      value: '0',
      data
    }
  });
  if (typeof sendTransactionStatusId !== 'string' || !sendTransactionStatusId) {
    throw payoutError('TURNKEY_STATUS_ID_MISSING', 'Turnkey did not return a transaction status identifier.');
  }

  // Submission is not settlement. A separate reconciler must verify the chain receipt.
  let status = null;
  for (let attempt = 0; attempt < pollAttempts; attempt++) {
    if (attempt) await sleep(pollIntervalMs);
    status = await turnkey.getSendTransactionStatus({ organizationId, sendTransactionStatusId });
    const state = String(status && status.txStatus && status.txStatus.status || '').toUpperCase();
    if (['INCLUDED', 'COMPLETED', 'FAILED'].includes(state)) break;
  }
  const txStatus = String(status && status.txStatus && status.txStatus.status || 'INITIALIZED').toUpperCase();
  const transactionHash = status && ((status.eth && status.eth.txHash) ||
    (status.txStatus && status.txStatus.eth && status.txStatus.eth.txHash));
  return {
    submitted: true,
    pending: !['INCLUDED', 'COMPLETED', 'FAILED'].includes(txStatus),
    failed: txStatus === 'FAILED',
    included: txStatus === 'INCLUDED' || txStatus === 'COMPLETED',
    sendTransactionStatusId,
    transactionHash: typeof transactionHash === 'string' ? transactionHash : null,
    status: txStatus,
    chainId: rules.CHAIN_ID,
    tokenContract: rules.CONTRACT_ADDRESS,
    sender: ALLOCATION_WALLET,
    destinationAddress: normalizedDestination,
    amountRaw: BigInt(amountRaw).toString()
  };
}

module.exports = { ALLOCATION_WALLET, CAIP2, encodeTransfer, submitSponsoredTransfer };
