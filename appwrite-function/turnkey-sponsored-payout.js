'use strict';

const rules = require('./withdrawal-rules');

// Staging-only Turnkey transaction-management adapter.
// It deliberately has no direct-key or raw-signing fallback.
const ALLOCATION_WALLET = '0xD4B30732782754F64E52deF847586cffDfB7F115';
const CAIP2 = 'eip155:97';
const TRANSFER_SELECTOR = '0xa9059cbb';

function encodeTransfer(destination, amountRaw) {
  const to = rules.normalizeAddress(destination);
  if (typeof amountRaw !== 'string' || !/^\\d{1,78}$/.test(amountRaw) || BigInt(amountRaw) <= 0n) {
    throw Object.assign(new TypeError('A positive integer token amount is required.'), { code: 'INVALID_PAYOUT_AMOUNT' });
  }
  return TRANSFER_SELECTOR + to.slice(2).toLowerCase().padStart(64, '0') +
    BigInt(amountRaw).toString(16).padStart(64, '0');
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
    throw Object.assign(new Error('Staging sponsored payouts are disabled.'), { code: 'SPONSORED_PAYOUTS_DISABLED' });
  }
  if (!turnkey || typeof turnkey.ethSendTransaction !== 'function' ||
      typeof turnkey.getSendTransactionStatus !== 'function') {
    throw Object.assign(new Error('Turnkey transaction management is not configured.'), { code: 'TURNKEY_TRANSACTION_MANAGER_UNAVAILABLE' });
  }
  if (!organizationId || typeof organizationId !== 'string') {
    throw Object.assign(new Error('Turnkey organization is not configured.'), { code: 'TURNKEY_ORGANIZATION_REQUIRED' });
  }
  if (!Number.isInteger(pollAttempts) || pollAttempts < 0 || pollAttempts > 30) {
    throw Object.assign(new TypeError('Invalid transaction polling limit.'), { code: 'INVALID_POLL_LIMIT' });
  }
  const sender = rules.normalizeAddress(from);
  if (sender.toLowerCase() !== ALLOCATION_WALLET.toLowerCase()) {
    throw Object.assign(new Error('Only the registered SafePal allocation wallet may fund staging payouts.'), { code: 'PAYOUT_SENDER_NOT_ALLOWED' });
  }
  const to = rules.CONTRACT_ADDRESS;
  const data = encodeTransfer(destinationAddress, amountRaw);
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
    throw Object.assign(new Error('Turnkey did not return a transaction status identifier.'), { code: 'TURNKEY_STATUS_ID_MISSING' });
  }

  // Submission is not settlement. If polling is not explicitly requested, return
  // a pending status and let a separate reconciler verify the chain receipt.
  let status = null;
  for (let attempt = 0; attempt < pollAttempts; attempt++) {
    if (attempt) await sleep(pollIntervalMs);
    status = await turnkey.getSendTransactionStatus({ organizationId, sendTransactionStatusId });
    const state = String(status && status.txStatus && status.txStatus.status || '').toUpperCase();
    if (state === 'INCLUDED' || state === 'COMPLETED' || state === 'FAILED') break;
  }
  const txStatus = String(status && status.txStatus && status.txStatus.status || 'INITIALIZED').toUpperCase();
  const transactionHash = status && ((status.eth && status.eth.txHash) || (status.txStatus && status.txStatus.eth && status.txStatus.eth.txHash));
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
    destinationAddress: rules.normalizeAddress(destinationAddress),
    amountRaw: BigInt(amountRaw).toString()
  };
}

module.exports = { ALLOCATION_WALLET, CAIP2, encodeTransfer, submitSponsoredTransfer };
