'use strict';

const TOKEN = '0x6903a593920f9aa15d0673048a4d4eb40c5ee827';
const SENDER = '0xd4b30732782754f64e52def847586cffdfb7f115';
const CHAIN = 'eip155:97';
const SELECTOR = '0xa9059cbb';
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function fail(code, status = 503) {
  const error = new Error(code);
  error.code = code;
  error.status = status;
  throw error;
}

function encodeTransfer(destinationAddress, amountRaw) {
  if (!ADDRESS.test(String(destinationAddress || '')) ||
      !/^\d{1,78}$/.test(String(amountRaw || '')) ||
      BigInt(amountRaw) <= 0n || BigInt(amountRaw) >= (1n << 256n)) {
    fail('INVALID_WITHDRAWAL_TRANSFER', 400);
  }
  return SELECTOR + destinationAddress.slice(2).toLowerCase().padStart(64, '0') +
    BigInt(amountRaw).toString(16).padStart(64, '0');
}

function extractStatusId(response) {
  const candidates = [
    response?.activity?.result?.activity?.result?.ethSendTransactionResultV2?.sendTransactionStatusId,
    response?.activity?.result?.ethSendTransactionResultV2?.sendTransactionStatusId,
    response?.result?.activity?.result?.ethSendTransactionResultV2?.sendTransactionStatusId
  ];
  return candidates.find(value => typeof value === 'string' && value.length >= 8) || '';
}

async function submitSponsoredFundBTransfer({
  ticket,
  secret,
  now = Date.now(),
  enabled = false,
  verifyTicket,
  claimReplay,
  recordSubmission,
  resolveAllocationWallet,
  turnkeyPost,
  organizationId
}) {
  if (enabled !== true) fail('WITHDRAWAL_EXECUTION_DISABLED');
  if (typeof verifyTicket !== 'function' || typeof claimReplay !== 'function' ||
      typeof recordSubmission !== 'function' || typeof resolveAllocationWallet !== 'function' ||
      typeof turnkeyPost !== 'function') fail('WITHDRAWAL_EXECUTOR_NOT_CONFIGURED');
  if (!organizationId) fail('TURNKEY_ORGANIZATION_REQUIRED');
  const verified = await verifyTicket(ticket, secret, now);
  if (verified.chainId !== 97 || verified.tokenContract.toLowerCase() !== TOKEN ||
      verified.sender.toLowerCase() !== SENDER) fail('WITHDRAWAL_TICKET_SCOPE_MISMATCH', 401);

  // Claim before any provider call. A timeout after this point is ambiguous and
  // must be reconciled; it must never trigger a blind second submission.
  const claim = await claimReplay(verified);
  if (!claim || claim.claimed !== true) fail('WITHDRAWAL_REPLAY_ALREADY_CLAIMED', 409);

  const wallet = await resolveAllocationWallet(organizationId);
  if (!wallet || String(wallet.address || '').toLowerCase() !== SENDER ||
      !wallet.walletAccountId) fail('SAFEPAL_ALLOCATION_WALLET_NOT_REGISTERED', 503);

  const body = {
    type: 'ACTIVITY_TYPE_ETH_SEND_TRANSACTION_V2',
    timestampMs: String(Date.now()),
    organizationId,
    parameters: {
      from: SENDER,
      caip2: CHAIN,
      sponsor: true,
      calls: [{
        to: TOKEN,
        value: '0',
        data: encodeTransfer(verified.destinationAddress, verified.amountRaw)
      }]
    }
  };
  const response = await turnkeyPost('submit/eth_send_transaction', body);
  const statusId = extractStatusId(response);
  if (!statusId) fail('TURNKEY_SEND_STATUS_ID_MISSING', 502);

  // Persist the provider status ID before returning. If this write fails, leave
  // the replay claim locked; never resubmit a possibly broadcast transfer.
  await recordSubmission(verified, statusId);
  return {
    ok: true,
    submitted: true,
    pending: true,
    requestId: verified.requestId,
    sendTransactionStatusId: statusId,
    chainId: 97,
    tokenContract: TOKEN,
    sender: SENDER,
    destinationAddress: verified.destinationAddress,
    amountRaw: verified.amountRaw
  };
}

function extractTransactionStatus(response) {
  return response?.sendTransactionStatus ||
    response?.result?.sendTransactionStatus ||
    response?.transactionStatus ||
    null;
}


async function reconcileFundBTransfer({
  organizationId, sendTransactionStatusId, turnkeyPost, recordTransactionHash
}) {
  if (!organizationId || !/^[A-Za-z0-9_-]{8,256}$/.test(String(sendTransactionStatusId || '')) ||
      typeof turnkeyPost !== 'function' || typeof recordTransactionHash !== 'function') {
    fail('INVALID_TURNKEY_STATUS_QUERY', 400);
  }
  const response = await turnkeyPost('query/get_send_transaction_status', {
    organizationId, sendTransactionStatusId
  });
  const status = extractTransactionStatus(response) || response;
  const state = String(status?.txStatus?.status || status?.status || 'UNKNOWN').toUpperCase();
  const transactionHash = status?.eth?.txHash ||
    status?.txStatus?.eth?.txHash || status?.transactionHash || null;
  if (transactionHash) {
    if (!/^0x[a-fA-F0-9]{64}$/.test(transactionHash)) fail('TURNKEY_RETURNED_INVALID_TRANSACTION_HASH', 502);
    await recordTransactionHash(sendTransactionStatusId, transactionHash);
  }
  return {
    state,
    transactionHash,
    included: ['INCLUDED', 'COMPLETED'].includes(state),
    failed: state === 'FAILED',
    pending: !['INCLUDED', 'COMPLETED', 'FAILED'].includes(state)
  };
}

module.exports = {
  TOKEN, SENDER, CHAIN, encodeTransfer, extractStatusId,
  extractTransactionStatus, submitSponsoredFundBTransfer, reconcileFundBTransfer
};
