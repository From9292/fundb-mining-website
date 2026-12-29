'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { issueReservedWithdrawalTicket } = require('./withdrawal-execution-ticket');
const { verifyExecutionTicket } = require('./withdrawal-bridge-ticket');

const secret = 'staging-test-secret-that-is-at-least-32-bytes';
const row = {
  userId: 'user-1', status: 'PENDING', statusCode: 'PENDING',
  destinationAddress: '0x1111111111111111111111111111111111111111',
  amountUnits: '21000000000000000000', bscTestnetTxHash: '',
  chainId: 97, tokenContract: '0x6903a593920f9aa15d0673048a4d4eb40c5ee827'
};
const base = {
  requestId: 'a'.repeat(32), userId: 'user-1',
  databaseId: 'fundB_database', secret, now: 1700000000000,
  request: async (path, method) => {
    assert.match(path, /withdrawal_requests/);
    assert.equal(method, 'GET');
    return row;
  }
};

test('issues a short-lived ticket only for the authenticated owner reserved row', async () => {
  const result = await issueReservedWithdrawalTicket(base);
  const verified = verifyExecutionTicket(result.ticket, secret, base.now + 1000);
  assert.equal(verified.requestId, base.requestId);
  assert.equal(verified.userId, base.userId);
  assert.equal(verified.amountRaw, row.amountUnits);
  assert.equal(verified.chainId, 97);
});

test('rejects a reserved row belonging to another user', async () => {
  await assert.rejects(() => issueReservedWithdrawalTicket({
    ...base, userId: 'other-user'
  }), { code: 'WITHDRAWAL_NOT_FOUND' });
});

test('rejects non-pending, already-submitted, or wrong-network rows', async () => {
  await assert.rejects(() => issueReservedWithdrawalTicket({
    ...base, request: async () => ({ ...row, statusCode: 'PROCESSING' })
  }), { code: 'WITHDRAWAL_NOT_READY_FOR_EXECUTION' });
  await assert.rejects(() => issueReservedWithdrawalTicket({
    ...base, request: async () => ({ ...row, bscTestnetTxHash: '0x' + 'a'.repeat(64) })
  }), { code: 'WITHDRAWAL_NOT_READY_FOR_EXECUTION' });
  await assert.rejects(() => issueReservedWithdrawalTicket({
    ...base, request: async () => ({ ...row, chainId: 56 })
  }), { code: 'WITHDRAWAL_NETWORK_OR_TOKEN_MISMATCH' });
});
