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


const ALLOCATION_WALLET = '0xD4B30732782754F64E52deF847586cffDfB7F115';

test('inspects the FundB SafePal allocation wallet on BNB testnet without enabling signing', async () => {
  const calls = [];
  const rpc = async (_url, method, params) => {
    calls.push({ method, params });
    if (method === 'eth_chainId') return '0x61';
    if (method === 'eth_getCode') return '0x6001600055';
    if (method === 'eth_getBalance') return '0x1';
    if (method === 'eth_call') return '0x2';
    throw new Error('Unexpected RPC method');
  };
  const result = await inspectSponsor({
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org',
    walletAddress: ALLOCATION_WALLET,
    rpc
  });
  assert.equal(result.walletAddress, ALLOCATION_WALLET);
  assert.equal(result.chainId, 97);
  assert.equal(result.contract, '0x6903A593920F9aA15D0673048A4D4eb40c5eE827');
  assert.equal(result.payoutEnabled, false);
  assert.equal(result.reason, 'SECURE_SIGNER_AND_ADMIN_LIMITS_NOT_CONFIGURED');
  assert.ok(calls.some(call => call.method === 'eth_getBalance' && call.params[0] === ALLOCATION_WALLET));
  assert.ok(calls.some(call => call.method === 'eth_call' && call.params[0].data.endsWith(ALLOCATION_WALLET.slice(2).toLowerCase())));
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


function receiptFixture(overrides = {}) {
  const txHash = '0x' + 'd'.repeat(64);
  const amountRaw = (21n * 10n ** 18n).toString();
  const amountHex = BigInt(amountRaw).toString(16).padStart(64, '0');
  const tx = {
    hash: txHash, from: WALLET,
    to: '0x6903A593920F9aA15D0673048A4D4eb40c5eE827',
    input: '0xa9059cbb' + addressWord(WALLET) + amountHex,
    ...(overrides.transaction || {})
  };
  const receipt = {
    transactionHash: txHash, status: '0x1', blockNumber: '0xf5',
    logs: [{
      address: '0x6903A593920F9aA15D0673048A4D4eb40c5eE827',
      topics: [
        '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
        '0x' + addressWord(WALLET), '0x' + addressWord(WALLET)
      ],
      data: '0x' + amountHex
    }],
    ...(overrides.receipt || {})
  };
  const rpc = async (_url, method) => {
    if (method === 'eth_chainId') return overrides.chainId || '0x61';
    if (method === 'eth_getTransactionByHash') return tx;
    if (method === 'eth_getTransactionReceipt') return receipt;
    if (method === 'eth_blockNumber') return '0x100';
    throw new Error('Unexpected RPC method ' + method);
  };
  return { txHash, amountRaw, rpc };
}

test('rejects sponsor payout proof from a non-testnet chain', async () => {
  const fixture = receiptFixture({ chainId: '0x38' });
  const result = await verifyTransferReceipt({
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org', transactionHash: fixture.txHash,
    sponsorWallet: WALLET, destinationAddress: WALLET, amountRaw: fixture.amountRaw, rpc: fixture.rpc
  });
  assert.equal(result.verified, false);
  assert.equal(result.reason, 'WRONG_CHAIN');
});

test('rejects sponsor payout transaction from an unexpected sender', async () => {
  const fixture = receiptFixture({ transaction: { from: '0x1111111111111111111111111111111111111111' } });
  const result = await verifyTransferReceipt({
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org', transactionHash: fixture.txHash,
    sponsorWallet: WALLET, destinationAddress: WALLET, amountRaw: fixture.amountRaw, rpc: fixture.rpc
  });
  assert.equal(result.verified, false);
  assert.equal(result.reason, 'TRANSACTION_SENDER_OR_CONTRACT_MISMATCH');
});

test('rejects sponsor payout transaction targeting a different token contract', async () => {
  const fixture = receiptFixture({ transaction: { to: '0x1111111111111111111111111111111111111111' } });
  const result = await verifyTransferReceipt({
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org', transactionHash: fixture.txHash,
    sponsorWallet: WALLET, destinationAddress: WALLET, amountRaw: fixture.amountRaw, rpc: fixture.rpc
  });
  assert.equal(result.verified, false);
  assert.equal(result.reason, 'TRANSACTION_SENDER_OR_CONTRACT_MISMATCH');
});

test('rejects altered recipient or amount in submitted ERC-20 calldata', async () => {
  const fixture = receiptFixture({ transaction: { input: '0xa9059cbb' + addressWord('0x1111111111111111111111111111111111111111') + '0'.repeat(64) } });
  const result = await verifyTransferReceipt({
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org', transactionHash: fixture.txHash,
    sponsorWallet: WALLET, destinationAddress: WALLET, amountRaw: fixture.amountRaw, rpc: fixture.rpc
  });
  assert.equal(result.verified, false);
  assert.equal(result.reason, 'TRANSFER_CALL_MISMATCH');
});

test('rejects receipt whose transaction hash does not match the requested hash', async () => {
  const fixture = receiptFixture({ receipt: { transactionHash: '0x' + 'e'.repeat(64) } });
  const result = await verifyTransferReceipt({
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org', transactionHash: fixture.txHash,
    sponsorWallet: WALLET, destinationAddress: WALLET, amountRaw: fixture.amountRaw, rpc: fixture.rpc
  });
  assert.equal(result.verified, false);
  assert.equal(result.reason, 'RECEIPT_HASH_MISMATCH');
});

test('rejects receipt without the exact selected-token Transfer event', async () => {
  const fixture = receiptFixture({ receipt: { logs: [] } });
  const result = await verifyTransferReceipt({
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org', transactionHash: fixture.txHash,
    sponsorWallet: WALLET, destinationAddress: WALLET, amountRaw: fixture.amountRaw, rpc: fixture.rpc
  });
  assert.equal(result.verified, false);
  assert.equal(result.reason, 'TRANSFER_EVENT_MISMATCH');
});


test('treasury signer fails closed when required server secrets or limits are absent', async () => {
  const { submitSponsoredTransfer } = require('./payout-sponsor');
  await assert.rejects(
    submitSponsoredTransfer({ destinationAddress: WALLET, amountRaw: '1', env: {
      FUNDB_BSC_TESTNET_RPC_URL: 'https://bsc-testnet-dataseed.bnbchain.org',
      FUNDB_TREASURY_ADDRESS: WALLET,
      FUNDB_PAYOUT_MAX_TRANSFER_RAW: '100',
      FUNDB_MIN_TBNB_RESERVE_WEI: '1'
    } }),
    error => error.code === 'TREASURY_SIGNER_NOT_CONFIGURED'
  );
});

test('treasury signer refuses a signing key that does not match the approved treasury address', async () => {
  const { submitSponsoredTransfer } = require('./payout-sponsor');
  await assert.rejects(
    submitSponsoredTransfer({ destinationAddress: WALLET, amountRaw: '1', env: {
      FUNDB_BSC_TESTNET_RPC_URL: 'https://bsc-testnet-dataseed.bnbchain.org',
      FUNDB_TREASURY_PRIVATE_KEY: '0x' + '11'.repeat(32),
      FUNDB_TREASURY_ADDRESS: WALLET,
      FUNDB_PAYOUT_MAX_TRANSFER_RAW: '100',
      FUNDB_MIN_TBNB_RESERVE_WEI: '1'
    } }),
    error => error.code === 'TREASURY_SIGNER_ADDRESS_MISMATCH'
  );
});
