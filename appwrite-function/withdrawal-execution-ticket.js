'use strict';

const rules = require('./withdrawal-rules');
const { createExecutionTicket } = require('./withdrawal-bridge-ticket');

function fail(code, statusCode = 409) {
  const error = new Error(code);
  error.code = code;
  error.statusCode = statusCode;
  throw error;
}

async function issueReservedWithdrawalTicket({
  requestId, userId, request, databaseId,
  withdrawalsTableId = 'withdrawal_requests',
  secret, now = Date.now()
}) {
  if (!/^[a-f0-9]{32}$/.test(String(requestId || '')) || !userId ||
      typeof request !== 'function' || !databaseId || !withdrawalsTableId) {
    fail('INVALID_WITHDRAWAL_TICKET_REQUEST', 400);
  }
  const path = '/tablesdb/' + encodeURIComponent(databaseId) + '/tables/' +
    encodeURIComponent(withdrawalsTableId) + '/rows/' + encodeURIComponent(requestId);
  const row = await request(path, 'GET');
  if (!row || String(row.userId || '') !== String(userId)) fail('WITHDRAWAL_NOT_FOUND', 404);
  const status = String(row.statusCode || row.status || '').toUpperCase();
  if (status !== 'PENDING' || row.bscTestnetTxHash) fail('WITHDRAWAL_NOT_READY_FOR_EXECUTION', 409);
  if (Number(row.chainId) !== rules.CHAIN_ID ||
      String(row.tokenContract || '').toLowerCase() !== rules.CONTRACT_ADDRESS.toLowerCase()) {
    fail('WITHDRAWAL_NETWORK_OR_TOKEN_MISMATCH', 409);
  }
  const amountRaw = String(row.amountUnits || '');
  if (!/^\d{1,78}$/.test(amountRaw) || BigInt(amountRaw) <= 0n) fail('INVALID_WITHDRAWAL_AMOUNT', 409);
  const ticket = createExecutionTicket({
    requestId, userId,
    destinationAddress: row.destinationAddress,
    amountRaw
  }, secret, now);
  return {
    ok: true,
    requestId,
    ticket,
    amountRaw,
    expiresAt: Number(now) + 60000,
    chainId: rules.CHAIN_ID,
    tokenContract: rules.CONTRACT_ADDRESS,
    sender: '0xD4B30732782754F64E52deF847586cffDfB7F115'
  };
}

module.exports = { issueReservedWithdrawalTicket };
