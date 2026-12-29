const test = require('node:test');
const assert = require('node:assert/strict');
const { TRANSFER_TOPIC, verifyTransferReceipt } = require('./turnkey-withdrawal-receipt');
const { ALLOCATION_WALLET, encodeTransfer } = require('./turnkey-sponsored-payout');
const rules = require('./withdrawal-rules');

const DESTINATION = '0x1111111111111111111111111111111111111111';
const AMOUNT = (21n * 10n ** 18n).toString();
const hash = '0x' + 'a'.repeat(64);
const topicAddress = address => '0x' + address.toLowerCase().replace(/^0x/, '').padStart(64, '0');
function response(result) { return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result }) }; }
function validTransaction(overrides = {}) { return { from: ALLOCATION_WALLET, to: rules.CONTRACT_ADDRESS, value: '0x0', input: encodeTransfer(DESTINATION, AMOUNT), ...overrides }; }
function mockFetch({ chain = '0x61', receipt, transaction = validTransaction(), head = '0x70' } = {}) {
  const calls = [];
  return {
    calls,
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body); calls.push(body.method);
      if (body.method === 'eth_chainId') return response(chain);
      if (body.method === 'eth_getTransactionReceipt') return response(receipt);
      if (body.method === 'eth_getTransactionByHash') return response(transaction);
      if (body.method === 'eth_blockNumber') return response(head);
      throw new Error('Unexpected RPC method');
    }
  };
}
function validReceipt(overrides = {}) {
  return {
    status: '0x1',
    from: ALLOCATION_WALLET,
    to: rules.CONTRACT_ADDRESS,
    blockNumber: '0x64',
    logs: [{
      address: rules.CONTRACT_ADDRESS,
      topics: [TRANSFER_TOPIC, topicAddress(ALLOCATION_WALLET), topicAddress(DESTINATION)],
      data: '0x' + BigInt(AMOUNT).toString(16).padStart(64, '0')
    }],
    ...overrides
  };
}

test('verifies exact FUNDB Transfer event on chain 97 after confirmation threshold', async () => {
  const mock = mockFetch({ receipt: validReceipt(), head: '0x70' });
  const proof = await verifyTransferReceipt({
    transactionHash: hash, destinationAddress: DESTINATION, amountRaw: AMOUNT,
    fetchImpl: mock.fetch, rpcUrls: ['https://test-rpc.invalid'], confirmationsRequired: 12
  });
  assert.equal(proof.verified, true);
  assert.equal(proof.chainId, 97);
  assert.equal(proof.sender, ALLOCATION_WALLET);
  assert.equal(proof.destinationAddress, DESTINATION);
  assert.equal(proof.amountRaw, AMOUNT);
  assert.equal(proof.confirmations, 13);
});

test('does not verify a receipt before required confirmations', async () => {
  const mock = mockFetch({ receipt: validReceipt(), head: '0x68' });
  const proof = await verifyTransferReceipt({
    transactionHash: hash, destinationAddress: DESTINATION, amountRaw: AMOUNT,
    fetchImpl: mock.fetch, rpcUrls: ['https://test-rpc.invalid'], confirmationsRequired: 12
  });
  assert.equal(proof.verified, false);
  assert.equal(proof.pending, true);
  assert.equal(proof.reason, 'CONFIRMATIONS_PENDING');
});

test('does not verify a missing or reverted receipt', async () => {
  const missing = mockFetch({ receipt: null });
  const pending = await verifyTransferReceipt({
    transactionHash: hash, destinationAddress: DESTINATION, amountRaw: AMOUNT,
    fetchImpl: missing.fetch, rpcUrls: ['https://test-rpc.invalid']
  });
  assert.equal(pending.pending, true);
  const reverted = mockFetch({ receipt: validReceipt({ status: '0x0' }) });
  const failed = await verifyTransferReceipt({
    transactionHash: hash, destinationAddress: DESTINATION, amountRaw: AMOUNT,
    fetchImpl: reverted.fetch, rpcUrls: ['https://test-rpc.invalid']
  });
  assert.equal(failed.failed, true);
  assert.equal(failed.verified, true);
  assert.equal(failed.receiptFailed, true);
});

test('rejects wrong chain, sender, contract, recipient, amount and duplicate transfer events', async () => {
  const cases = [
    { chain: '0x1', receipt: validReceipt(), code: 'WRONG_BLOCKCHAIN' },
    { receipt: validReceipt({ from: DESTINATION }), code: 'RECEIPT_SENDER_OR_CONTRACT_MISMATCH' },
    { receipt: validReceipt({ to: DESTINATION }), code: 'RECEIPT_SENDER_OR_CONTRACT_MISMATCH' },
    { receipt: validReceipt(), transaction: validTransaction({ input: '0x1234' }), code: 'RECEIPT_SENDER_OR_CONTRACT_MISMATCH' },
    { receipt: validReceipt({ logs: [] }), code: 'TRANSFER_EVENT_MISMATCH' },
    { receipt: validReceipt({ logs: [validReceipt().logs[0], validReceipt().logs[0]] }), code: 'TRANSFER_EVENT_MISMATCH' },
    { receipt: validReceipt({ logs: [{ ...validReceipt().logs[0], data: '0x' + '0'.repeat(63) + '1' }] }), code: 'TRANSFER_EVENT_MISMATCH' }
  ];
  for (const item of cases) {
    const mock = mockFetch({ chain: item.chain || '0x61', receipt: item.receipt, transaction: item.transaction || validTransaction() });
    await assert.rejects(verifyTransferReceipt({
      transactionHash: hash, destinationAddress: DESTINATION, amountRaw: AMOUNT,
      fetchImpl: mock.fetch, rpcUrls: ['https://test-rpc.invalid']
    }), { code: item.code });
  }
});

test('rejects malformed hashes and invalid amounts before RPC access', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error('must not call RPC'); };
  await assert.rejects(verifyTransferReceipt({
    transactionHash: 'bad', destinationAddress: DESTINATION, amountRaw: AMOUNT, fetchImpl
  }), { code: 'INVALID_TRANSACTION_HASH' });
  await assert.rejects(verifyTransferReceipt({
    transactionHash: hash, destinationAddress: DESTINATION, amountRaw: '0', fetchImpl
  }), { code: 'INVALID_PAYOUT_AMOUNT' });
  assert.equal(calls, 0);
});
