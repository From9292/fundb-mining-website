const test = require('node:test');
const assert = require('node:assert/strict');
const { inspectSponsor, addressWord, verifyTransferReceipt } = require('./payout-sponsor');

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

test('verifies only a sufficiently confirmed exact FUNDB transfer receipt', async () => {
  const txHash = '0x' + 'a'.repeat(64);
  const amountRaw = (21n * 10n ** 18n).toString();
  const amountHex = BigInt(amountRaw).toString(16).padStart(64, '0');
  const rpc = async (_url, method) => {
    if (method === 'eth_chainId') return '0x61';
    if (method === 'eth_getTransactionByHash') return {
      hash: txHash, from: WALLET, to: '0x6903A593920F9aA15D0673048A4D4eb40c5eE827',
      input: '0xa9059cbb' + addressWord(WALLET) + amountHex
    };
    if (method === 'eth_getTransactionReceipt') return {
      transactionHash: txHash, status: '0x1', blockNumber: '0xf5',
      logs: [{
        address: '0x6903A593920F9aA15D0673048A4D4eb40c5eE827',
        topics: [
          '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
          '0x' + addressWord(WALLET), '0x' + addressWord(WALLET)
        ],
        data: '0x' + amountHex
      }]
    };
    if (method === 'eth_blockNumber') return '0x100';
    throw new Error('Unexpected RPC method ' + method);
  };
  const result = await verifyTransferReceipt({
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org', transactionHash: txHash,
    sponsorWallet: WALLET, destinationAddress: WALLET, amountRaw, minimumConfirmations: 12, rpc
  });
  assert.equal(result.verified, true);
  assert.equal(result.chainId, 97);
  assert.equal(result.tokenContract, '0x6903A593920F9aA15D0673048A4D4eb40c5eE827');
  assert.equal(result.amountRaw, amountRaw);
  assert.equal(result.confirmations, 12);
});

test('does not confirm a transfer before the required confirmation depth', async () => {
  const txHash = '0x' + 'b'.repeat(64);
  const amountRaw = (21n * 10n ** 18n).toString();
  const amountHex = BigInt(amountRaw).toString(16).padStart(64, '0');
  const rpc = async (_url, method) => {
    if (method === 'eth_chainId') return '0x61';
    if (method === 'eth_getTransactionByHash') return {
      hash: txHash, from: WALLET, to: '0x6903A593920F9aA15D0673048A4D4eb40c5eE827',
      input: '0xa9059cbb' + addressWord(WALLET) + amountHex
    };
    if (method === 'eth_getTransactionReceipt') return {
      transactionHash: txHash, status: '0x1', blockNumber: '0x100', logs: []
    };
    if (method === 'eth_blockNumber') return '0x100';
    throw new Error('Unexpected RPC method ' + method);
  };
  const result = await verifyTransferReceipt({
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org', transactionHash: txHash,
    sponsorWallet: WALLET, destinationAddress: WALLET, amountRaw, minimumConfirmations: 12, rpc
  });
  assert.equal(result.verified, false);
  assert.equal(result.pending, true);
  assert.equal(result.reason, 'CONFIRMATIONS_PENDING');
});

test('does not verify a reverted transfer as successful', async () => {
  const txHash = '0x' + 'c'.repeat(64);
  const amountRaw = (21n * 10n ** 18n).toString();
  const amountHex = BigInt(amountRaw).toString(16).padStart(64, '0');
  const rpc = async (_url, method) => {
    if (method === 'eth_chainId') return '0x61';
    if (method === 'eth_getTransactionByHash') return {
      hash: txHash, from: WALLET, to: '0x6903A593920F9aA15D0673048A4D4eb40c5eE827',
      input: '0xa9059cbb' + addressWord(WALLET) + amountHex
    };
    if (method === 'eth_getTransactionReceipt') return { transactionHash: txHash, status: '0x0', blockNumber: '0xf5', logs: [] };
    if (method === 'eth_blockNumber') return '0x100';
    throw new Error('Unexpected RPC method ' + method);
  };
  const result = await verifyTransferReceipt({
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org', transactionHash: txHash,
    sponsorWallet: WALLET, destinationAddress: WALLET, amountRaw, rpc
  });
  assert.equal(result.verified, false);
  assert.equal(result.receiptFailed, true);
});
