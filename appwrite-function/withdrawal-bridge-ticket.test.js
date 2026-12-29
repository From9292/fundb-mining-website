'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('./withdrawal-rules');
const { createExecutionTicket, verifyExecutionTicket, MAX_TTL_MS } = require('./withdrawal-bridge-ticket');

const secret = 'staging-only-test-secret-with-at-least-32-bytes';
const input = {
  requestId: '0123456789abcdef0123456789abcdef',
  userId: 'authenticated-user-123',
  destinationAddress: '0x1111111111111111111111111111111111111111',
  amountRaw: '21000000000000000000'
};

test('execution ticket binds exact BSC testnet transfer and expires quickly', () => {
  const now = 1_800_000_000_000;
  const ticket = createExecutionTicket(input, secret, now);
  const value = verifyExecutionTicket(ticket, secret, now + 1);
  assert.equal(value.requestId, input.requestId);
  assert.equal(value.userId, input.userId);
  assert.equal(value.destinationAddress.toLowerCase(), input.destinationAddress.toLowerCase());
  assert.equal(value.amountRaw, input.amountRaw);
  assert.equal(value.chainId, 97);
  assert.equal(value.tokenContract, rules.CONTRACT_ADDRESS.toLowerCase());
  assert.equal(value.expiresAt - value.issuedAt, MAX_TTL_MS);
});

test('ticket cannot be modified or verified with another secret', () => {
  const ticket = createExecutionTicket(input, secret, 1_800_000_000_000);
  const [body, signature] = ticket.split('.');
  assert.throws(() => verifyExecutionTicket(body + 'A.' + signature, secret, 1_800_000_000_001));
  assert.throws(() => verifyExecutionTicket(ticket, secret + '-wrong', 1_800_000_000_001));
});

test('expired, future-issued, malformed, and missing-secret tickets fail closed', () => {
  const now = 1_800_000_000_000;
  const ticket = createExecutionTicket(input, secret, now);
  assert.throws(() => verifyExecutionTicket(ticket, secret, now + MAX_TTL_MS));
  assert.throws(() => verifyExecutionTicket(ticket, secret, now - 6000));
  assert.throws(() => verifyExecutionTicket('not-a-ticket', secret, now));
  assert.throws(() => createExecutionTicket(input, 'short', now), /not configured/i);
});

test('ticket creation rejects malformed request IDs, recipients, and amounts', () => {
  assert.throws(() => createExecutionTicket({ ...input, requestId: 'bad' }, secret));
  assert.throws(() => createExecutionTicket({ ...input, destinationAddress: '0x1234' }, secret));
  assert.throws(() => createExecutionTicket({ ...input, amountRaw: '0' }, secret));
  assert.throws(() => createExecutionTicket({ ...input, amountRaw: '1.5' }, secret));
});
