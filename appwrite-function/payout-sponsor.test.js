const test = require('node:test');
const assert = require('node:assert/strict');
const { inspectSponsor, addressWord } = require('./payout-sponsor');

const WALLET = '0xeccfc01cbf7dcbfad98f87485361f70c8080e833';

test('does not claim a sponsor exists when configuration is absent', async () => {
  const result = await inspectSponsor({ rpcUrl: '', walletAddress: '' });
  assert.equal(result.configured, false);
  assert.equal(result.payoutEnabled, false);
});

test('builds a correctly padded ERC-20 balanceOf address argument', () => {
  assert.equal(addressWord(WALLET), WALLET.slice(2).toLowerCase().padStart(64, '0'));
});

test('inspects testnet chain, contract code, native gas and selected-token balance read-only', async () => {
  const calls = [];
  const rpc = async (_url, method, params) => {
    calls.push({ method, params });
    if (method === 'eth_chainId') return '0x61';
    if (method === 'eth_getCode') return '0x6001600055';
    if (method === 'eth_getBalance') return '0x1234';
    if (method === 'eth_call') return '0x2a';
    throw new Error('Unexpected RPC method');
  };
  const result = await inspectSponsor({ rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org', walletAddress: WALLET, rpc });
  assert.equal(result.chainId, 97);
  assert.equal(result.contract, '0x6903A593920F9aA15D0673048A4D4eb40c5eE827');
  assert.equal(result.nativeBalanceWei, '4660');
  assert.equal(result.tokenBalanceRaw, '42');
  assert.equal(result.payoutEnabled, false);
  assert.equal(result.reason, 'SECURE_SIGNER_AND_ADMIN_LIMITS_NOT_CONFIGURED');
  assert.deepEqual(calls.map(c => c.method).sort(), ['eth_call','eth_chainId','eth_getBalance','eth_getCode'].sort());
});

test('disables sponsor readiness on the wrong chain', async () => {
  const result = await inspectSponsor({
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org', walletAddress: WALLET,
    rpc: async (_url, method) => method === 'eth_chainId' ? '0x38' : '0x'
  });
  assert.equal(result.payoutEnabled, false);
  assert.equal(result.reason, 'WRONG_CHAIN');
});
