const test = require('node:test');
const assert = require('node:assert/strict');
const { ALLOCATION_WALLET, CAIP2, encodeTransfer, submitSponsoredTransfer } = require('./turnkey-sponsored-payout');
const rules = require('./withdrawal-rules');

const DESTINATION = '0x1111111111111111111111111111111111111111';
const AMOUNT = (21n * 10n ** 18n).toString();

test('encodes an exact ERC-20 transfer call using integer base units', () => {
  const data = encodeTransfer(DESTINATION, AMOUNT);
  assert.equal(data.slice(0, 10), '0xa9059cbb');
  assert.equal(data.slice(10, 74), DESTINATION.slice(2).toLowerCase().padStart(64, '0'));
  assert.equal(BigInt('0x' + data.slice(74)), BigInt(AMOUNT));
});

test('accepts decimal-digit base-unit amounts and canonicalizes leading zeroes', () => {
  const data = encodeTransfer(DESTINATION, '00021');
  assert.equal(BigInt('0x' + data.slice(74)), 21n);
});

test('rejects invalid, zero, negative, non-decimal and over-uint256 amounts', () => {
  for (const amount of ['0', '-1', '1.5', ' 21', 'abc', (1n << 256n).toString()]) {
    assert.throws(() => encodeTransfer(DESTINATION, amount), { code: 'INVALID_PAYOUT_AMOUNT' });
  }
  assert.throws(() => encodeTransfer('bad-address', AMOUNT));
});

test('keeps payouts disabled by default and never contacts Turnkey', async () => {
  let called = false;
  await assert.rejects(submitSponsoredTransfer({
    turnkey: { ethSendTransaction: async () => { called = true; }, getSendTransactionStatus: async () => ({}) },
    organizationId: 'org', from: ALLOCATION_WALLET, destinationAddress: DESTINATION, amountRaw: AMOUNT
  }), { code: 'SPONSORED_PAYOUTS_DISABLED' });
  assert.equal(called, false);
});

test('rejects any sender other than the exact SafePal allocation wallet', async () => {
  let called = false;
  await assert.rejects(submitSponsoredTransfer({
    enabled: true,
    turnkey: { ethSendTransaction: async () => { called = true; }, getSendTransactionStatus: async () => ({}) },
    organizationId: 'org', from: '0x2222222222222222222222222222222222222222',
    destinationAddress: DESTINATION, amountRaw: AMOUNT
  }), { code: 'PAYOUT_SENDER_NOT_ALLOWED' });
  assert.equal(called, false);
});

test('submits only the FUNDB contract transfer on BNB testnet with Turnkey gas sponsorship', async () => {
  let sent;
  const result = await submitSponsoredTransfer({
    enabled: true,
    turnkey: {
      ethSendTransaction: async args => { sent = args; return 'status-123'; },
      getSendTransactionStatus: async () => ({ txStatus: { status: 'BROADCASTING' } })
    },
    organizationId: 'org',
    from: ALLOCATION_WALLET,
    destinationAddress: DESTINATION,
    amountRaw: AMOUNT
  });
  assert.equal(sent.organizationId, 'org');
  assert.equal(sent.transaction.from, ALLOCATION_WALLET);
  assert.equal(sent.transaction.to, rules.CONTRACT_ADDRESS);
  assert.equal(sent.transaction.caip2, CAIP2);
  assert.equal(sent.transaction.sponsor, true);
  assert.equal(sent.transaction.value, '0');
  assert.equal(sent.transaction.data, encodeTransfer(DESTINATION, AMOUNT));
  assert.equal(result.submitted, true);
  assert.equal(result.pending, true);
  assert.equal(result.sendTransactionStatusId, 'status-123');
  assert.equal(result.transactionHash, null);
  assert.equal(result.chainId, 97);
});

test('returns an included transaction hash but does not claim receipt verification', async () => {
  const hash = '0x' + 'a'.repeat(64);
  const result = await submitSponsoredTransfer({
    enabled: true,
    pollAttempts: 1,
    turnkey: {
      ethSendTransaction: async () => 'status-456',
      getSendTransactionStatus: async () => ({
        txStatus: { status: 'INCLUDED' },
        eth: { txHash: hash }
      })
    },
    organizationId: 'org', from: ALLOCATION_WALLET,
    destinationAddress: DESTINATION, amountRaw: AMOUNT
  });
  assert.equal(result.included, true);
  assert.equal(result.transactionHash, hash);
  assert.equal(result.pending, false);
  assert.equal(result.status, 'INCLUDED');
});

test('rejects invalid polling settings before any transaction submission', async () => {
  let called = false;
  const turnkey = {
    ethSendTransaction: async () => { called = true; return 'x'; },
    getSendTransactionStatus: async () => ({})
  };
  for (const config of [{ pollAttempts: 31 }, { pollIntervalMs: -1 }, { pollIntervalMs: 30001 }]) {
    await assert.rejects(submitSponsoredTransfer({
      enabled: true, ...config, turnkey, organizationId: 'org', from: ALLOCATION_WALLET,
      destinationAddress: DESTINATION, amountRaw: AMOUNT
    }), { code: 'INVALID_POLL_LIMIT' });
  }
  assert.equal(called, false);
});
