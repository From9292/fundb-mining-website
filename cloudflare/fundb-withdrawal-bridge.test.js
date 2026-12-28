'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { verifyWithdrawalTicket, CHAIN_ID, TOKEN, SENDER } = require('./fundb-withdrawal-bridge');

const secret = 'staging-test-secret-that-is-at-least-32-bytes';
function makeTicket(overrides = {}, key = secret, now = 1700000000000) {
  const value = {
    v: 1, requestId: 'a'.repeat(32), userId: 'user-test',
    destinationAddress: '0x1111111111111111111111111111111111111111',
    amountRaw: '21000000000000000000', chainId: CHAIN_ID,
    tokenContract: TOKEN, sender: SENDER, issuedAt: now,
    expiresAt: now + 60000, nonce: 'A'.repeat(32), ...overrides
  };
  const body = Buffer.from(JSON.stringify(value)).toString('base64url');
  const signature = crypto.createHmac('sha256', key).update(body).digest('base64url');
  return body + '.' + signature;
}
test('accepts an authentic, unexpired ticket bound to BSC testnet FUNDB and SafePal', async () => {
  const ticket = makeTicket();
  const result = await verifyWithdrawalTicket(ticket, secret, 1700000001000);
  assert.equal(result.requestId, 'a'.repeat(32));
  assert.equal(result.chainId, 97);
  assert.equal(result.sender, SENDER);
  assert.equal(result.amountRaw, '21000000000000000000');
});
test('rejects a changed signature', async () => {
  const ticket = makeTicket();
  await assert.rejects(() => verifyWithdrawalTicket(ticket.split('.')[0] + '.' + (ticket.split('.')[1][0] === 'A' ? 'B' : 'A') + ticket.split('.')[1].slice(1), secret, 1700000001000), { code: 'INVALID_WITHDRAWAL_TICKET_SIGNATURE' });
});
test('rejects expired tickets and wrong chain/contract/sender', async () => {
  await assert.rejects(() => verifyWithdrawalTicket(makeTicket(), secret, 1700000060000), { code: 'EXPIRED_OR_INVALID_WITHDRAWAL_TICKET' });
  for (const change of [{ chainId: 56 }, { tokenContract: '0x' + '2'.repeat(40) }, { sender: '0x' + '3'.repeat(40) }]) {
    await assert.rejects(() => verifyWithdrawalTicket(makeTicket(change), secret, 1700000001000), { code: 'EXPIRED_OR_INVALID_WITHDRAWAL_TICKET' });
  }
});
test('fails closed when bridge secret is missing or too short', async () => {
  await assert.rejects(() => verifyWithdrawalTicket(makeTicket(), 'short', 1700000001000), { code: 'WITHDRAWAL_BRIDGE_NOT_CONFIGURED' });
});


const { createExecutionTicket } = require('../appwrite-function/withdrawal-bridge-ticket');

test('accepts the exact ticket produced by Guardian ticket issuer (cross-service contract)', async () => {
  const issuedAt = 1700000000000;
  const ticket = createExecutionTicket({
    requestId: 'b'.repeat(32),
    userId: 'user-test',
    destinationAddress: '0x1111111111111111111111111111111111111111',
    amountRaw: '21000000000000000000'
  }, secret, issuedAt);
  const result = await verifyWithdrawalTicket(ticket, secret, issuedAt + 1000);
  assert.equal(result.requestId, 'b'.repeat(32));
  assert.equal(result.userId, 'user-test');
  assert.equal(result.destinationAddress.toLowerCase(), '0x1111111111111111111111111111111111111111');
  assert.equal(result.amountRaw, '21000000000000000000');
  assert.equal(result.sender, SENDER);
});
