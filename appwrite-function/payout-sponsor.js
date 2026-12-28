'use strict';

const https = require('node:https');
const rules = require('./withdrawal-rules');

function rpcRequest(url, method, params, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    if (target.protocol !== 'https:') {
      const error = new Error('Payout RPC must use HTTPS.');
      error.code = 'PAYOUT_RPC_HTTPS_REQUIRED';
      return reject(error);
    }
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
    const req = https.request(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(body.length) },
      timeout: timeoutMs
    }, response => {
      let raw = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { raw += chunk; });
      response.on('end', () => {
        let payload;
        try { payload = JSON.parse(raw); } catch (_) {
          return reject(Object.assign(new Error('Payout RPC returned invalid JSON.'), { code: 'PAYOUT_RPC_INVALID_RESPONSE' }));
        }
        if (response.statusCode < 200 || response.statusCode >= 300 || payload.error || payload.result === undefined) {
          return reject(Object.assign(new Error('Payout RPC request failed.'), { code: 'PAYOUT_RPC_REQUEST_FAILED' }));
        }
        resolve(payload.result);
      });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('Payout RPC timed out.'), { code: 'PAYOUT_RPC_TIMEOUT' })));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function addressWord(address) {
  const normalized = rules.normalizeAddress(address);
  return normalized.slice(2).toLowerCase().padStart(64, '0');
}

async function inspectSponsor({ rpcUrl, walletAddress, rpc = rpcRequest }) {
  if (!rpcUrl || !walletAddress) {
    return { configured: false, chainId: rules.CHAIN_ID, contract: rules.CONTRACT_ADDRESS,
      payoutEnabled: false, reason: 'SPONSOR_WALLET_NOT_CONFIGURED' };
  }
  const wallet = rules.normalizeAddress(walletAddress);
  const [chainHex, code, nativeHex, tokenHex] = await Promise.all([
    rpc(rpcUrl, 'eth_chainId', []),
    rpc(rpcUrl, 'eth_getCode', [rules.CONTRACT_ADDRESS, 'latest']),
    rpc(rpcUrl, 'eth_getBalance', [wallet, 'latest']),
    rpc(rpcUrl, 'eth_call', [{ to: rules.CONTRACT_ADDRESS, data: '0x70a08231' + addressWord(wallet) }, 'latest'])
  ]);
  const chainId = Number(BigInt(chainHex));
  if (chainId !== rules.CHAIN_ID) {
    return { configured: true, walletAddress: wallet, chainId, contract: rules.CONTRACT_ADDRESS,
      payoutEnabled: false, reason: 'WRONG_CHAIN' };
  }
  if (!/^0x[0-9a-fA-F]+$/.test(String(code || '')) || code === '0x') {
    return { configured: true, walletAddress: wallet, chainId, contract: rules.CONTRACT_ADDRESS,
      payoutEnabled: false, reason: 'TOKEN_CONTRACT_CODE_NOT_FOUND' };
  }
  const nativeBalanceWei = BigInt(nativeHex).toString();
  const tokenBalanceRaw = BigInt(tokenHex).toString();
  return {
    configured: true, walletAddress: wallet, chainId,
    contract: rules.CONTRACT_ADDRESS,
    nativeBalanceWei, tokenBalanceRaw,
    // Balance inspection alone never authorizes a payout or signs a transaction.
    payoutEnabled: false,
    reason: 'SECURE_SIGNER_AND_ADMIN_LIMITS_NOT_CONFIGURED'
  };
}


const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

async function verifyTransferReceipt({ rpcUrl, transactionHash, sponsorWallet, destinationAddress, amountRaw,
  minimumConfirmations = 12, rpc = rpcRequest }) {
  if (!/^0x[a-fA-F0-9]{64}$/.test(String(transactionHash || ''))) {
    return { verified: false, pending: false, reason: 'INVALID_TRANSACTION_HASH' };
  }
  const sponsor = rules.normalizeAddress(sponsorWallet);
  const destination = rules.normalizeAddress(destinationAddress);
  const expectedAmount = BigInt(amountRaw);
  if (expectedAmount <= 0n || !Number.isInteger(minimumConfirmations) || minimumConfirmations < 1) {
    return { verified: false, pending: false, reason: 'INVALID_EXPECTED_TRANSFER' };
  }
  const [chainHex, transaction, receipt, latestHex] = await Promise.all([
    rpc(rpcUrl, 'eth_chainId', []),
    rpc(rpcUrl, 'eth_getTransactionByHash', [transactionHash]),
    rpc(rpcUrl, 'eth_getTransactionReceipt', [transactionHash]),
    rpc(rpcUrl, 'eth_blockNumber', [])
  ]);
  if (Number(BigInt(chainHex)) !== rules.CHAIN_ID) {
    return { verified: false, pending: false, reason: 'WRONG_CHAIN' };
  }
  if (!receipt || !transaction) return { verified: false, pending: true, reason: 'TRANSACTION_NOT_MINED' };
  if (String(transaction.hash || '').toLowerCase() !== transactionHash.toLowerCase() ||
      String(transaction.from || '').toLowerCase() !== sponsor.toLowerCase() ||
      String(transaction.to || '').toLowerCase() !== rules.CONTRACT_ADDRESS.toLowerCase()) {
    return { verified: false, pending: false, reason: 'TRANSACTION_SENDER_OR_CONTRACT_MISMATCH' };
  }
  const input = String(transaction.input || transaction.data || '').toLowerCase();
  const expectedCall = '0xa9059cbb' + addressWord(destination) + expectedAmount.toString(16).padStart(64, '0');
  if (input !== expectedCall) {
    return { verified: false, pending: false, reason: 'TRANSFER_CALL_MISMATCH' };
  }
  if (String(receipt.transactionHash || '').toLowerCase() !== transactionHash.toLowerCase()) {
    return { verified: false, pending: false, reason: 'RECEIPT_HASH_MISMATCH' };
  }
  if (String(receipt.status || '').toLowerCase() === '0x0') {
    return { verified: false, failed: true, pending: false, receiptFailed: true,
      transactionHash, chainId: rules.CHAIN_ID, tokenContract: rules.CONTRACT_ADDRESS };
  }
  if (String(receipt.status || '').toLowerCase() !== '0x1') {
    return { verified: false, pending: true, reason: 'RECEIPT_STATUS_UNAVAILABLE' };
  }
  if (!receipt.blockNumber) return { verified: false, pending: true, reason: 'RECEIPT_BLOCK_UNAVAILABLE' };
  const receiptBlock = BigInt(receipt.blockNumber);
  const latestBlock = BigInt(latestHex);
  const confirmations = latestBlock >= receiptBlock ? Number(latestBlock - receiptBlock + 1n) : 0;
  if (confirmations < minimumConfirmations) {
    return { verified: false, pending: true, reason: 'CONFIRMATIONS_PENDING', confirmations };
  }
  const expectedFromTopic = '0x' + addressWord(sponsor);
  const expectedToTopic = '0x' + addressWord(destination);
  const matchingTransfer = (receipt.logs || []).some(log =>
    String(log.address || '').toLowerCase() === rules.CONTRACT_ADDRESS.toLowerCase() &&
    Array.isArray(log.topics) && log.topics.length >= 3 &&
    String(log.topics[0]).toLowerCase() === TRANSFER_TOPIC &&
    String(log.topics[1]).toLowerCase() === expectedFromTopic &&
    String(log.topics[2]).toLowerCase() === expectedToTopic &&
    BigInt(log.data || '0x0') === expectedAmount
  );
  if (!matchingTransfer) {
    return { verified: false, pending: false, reason: 'TRANSFER_EVENT_MISMATCH' };
  }
  return {
    verified: true, pending: false, transactionHash, chainId: rules.CHAIN_ID,
    tokenContract: rules.CONTRACT_ADDRESS, destinationAddress: destination,
    amountRaw: expectedAmount.toString(), confirmations
  };
}

module.exports = { rpcRequest, inspectSponsor, addressWord, verifyTransferReceipt };


// Server-side treasury signer for BNB Smart Chain testnet only.
// The private key must be configured as an encrypted Appwrite Function secret;
// it is never accepted from a request, returned by an API, or logged.
async function submitSponsoredTransfer({ destinationAddress, amountRaw, env = process.env, ethersLib }) {
  // The legacy helper signs a direct EOA transfer; it is NOT a MegaFuel-sponsored
  // withdrawal distributor and must never be used as a fallback. Keep all payout
  // execution disabled until the SafePal allocation wallet is imported through
  // Turnkey's encrypted user flow and the sponsored distributor is verified.
  const blocked = new Error('Sponsored withdrawals are not configured. No transaction was signed or sent.');
  blocked.code = 'SPONSORED_DISTRIBUTOR_NOT_CONFIGURED';
  throw blocked;
  const ethers = ethersLib || require('ethers');
  const rpcUrl = String(env.FUNDB_BSC_TESTNET_RPC_URL || '').trim();
  const privateKey = String(env.FUNDB_TREASURY_PRIVATE_KEY || '').trim();
  const treasuryInput = String(env.FUNDB_TREASURY_ADDRESS || '').trim();
  const maxPerTransferRaw = String(env.FUNDB_PAYOUT_MAX_TRANSFER_RAW || '');
  const minimumNativeReserveWei = String(env.FUNDB_MIN_TBNB_RESERVE_WEI || '');
  if (!rpcUrl || !privateKey || !treasuryInput ||
      !/^[0-9]+$/.test(maxPerTransferRaw) || !/^[0-9]+$/.test(minimumNativeReserveWei)) {
    const error = new Error('The secure treasury signer, RPC, and payout limits are not fully configured.');
    error.code = 'TREASURY_SIGNER_NOT_CONFIGURED';
    throw error;
  }
  const configuredTreasury = rules.normalizeAddress(treasuryInput);
  if (!rpcUrl.startsWith('https://')) {
    const error = new Error('The BNB testnet RPC must use HTTPS.');
    error.code = 'PAYOUT_RPC_HTTPS_REQUIRED';
    throw error;
  }
  const destination = rules.normalizeAddress(destinationAddress);
  const amount = BigInt(amountRaw);
  if (amount <= 0n || amount > BigInt(maxPerTransferRaw)) {
    const error = new Error('The requested transfer exceeds the configured per-transfer limit.');
    error.code = 'PAYOUT_LIMIT_EXCEEDED';
    throw error;
  }
  const provider = new ethers.JsonRpcProvider(rpcUrl, rules.CHAIN_ID, { staticNetwork: true });
  const wallet = new ethers.Wallet(privateKey, provider);
  if (wallet.address.toLowerCase() !== configuredTreasury.toLowerCase()) {
    const error = new Error('The configured signing key does not match the approved treasury address.');
    error.code = 'TREASURY_SIGNER_ADDRESS_MISMATCH';
    throw error;
  }
  const network = await provider.getNetwork();
  if (Number(network.chainId) !== rules.CHAIN_ID) {
    const error = new Error('The payout signer is connected to the wrong blockchain network.');
    error.code = 'WRONG_CHAIN';
    throw error;
  }
  const token = new ethers.Contract(rules.CONTRACT_ADDRESS, [
    'function transfer(address to,uint256 amount) returns (bool)',
    'function balanceOf(address account) view returns (uint256)'
  ], wallet);
  const code = await provider.getCode(rules.CONTRACT_ADDRESS);
  if (!code || code === '0x') {
    const error = new Error('The approved FUNDB testnet contract has no deployed bytecode.');
    error.code = 'TOKEN_CONTRACT_CODE_NOT_FOUND';
    throw error;
  }
  const [nativeBalance, tokenBalance] = await Promise.all([
    provider.getBalance(wallet.address),
    token.balanceOf(wallet.address)
  ]);
  if (nativeBalance < BigInt(minimumNativeReserveWei)) {
    const error = new Error('The treasury tBNB balance is below the configured protected gas reserve.');
    error.code = 'TREASURY_GAS_RESERVE_TOO_LOW';
    throw error;
  }
  if (tokenBalance < amount) {
    const error = new Error('The treasury does not hold enough FUNDB testnet tokens for this payout.');
    error.code = 'TREASURY_TOKEN_BALANCE_TOO_LOW';
    throw error;
  }
  const txRequest = await token.transfer.populateTransaction(destination, amount);
  const feeData = await provider.getFeeData();
  const gasLimit = await provider.estimateGas({ ...txRequest, from: wallet.address });
  const maxFeePerGas = feeData.maxFeePerGas || feeData.gasPrice;
  if (!maxFeePerGas) {
    const error = new Error('The testnet RPC did not provide a usable gas price.');
    error.code = 'PAYOUT_GAS_PRICE_UNAVAILABLE';
    throw error;
  }
  const requiredGas = gasLimit * maxFeePerGas;
  if (nativeBalance < requiredGas + BigInt(minimumNativeReserveWei)) {
    const error = new Error('The payout would consume the protected tBNB gas reserve.');
    error.code = 'TREASURY_GAS_RESERVE_WOULD_BE_BREACHED';
    throw error;
  }
  const tx = await wallet.sendTransaction({
    ...txRequest,
    chainId: rules.CHAIN_ID,
    gasLimit,
    ...(feeData.maxFeePerGas ? { maxFeePerGas: feeData.maxFeePerGas, maxPriorityFeePerGas: feeData.maxPriorityFeePerGas } : { gasPrice: feeData.gasPrice })
  });
  return {
    submitted: true,
    transactionHash: tx.hash,
    chainId: rules.CHAIN_ID,
    tokenContract: rules.CONTRACT_ADDRESS,
    treasuryAddress: wallet.address,
    destinationAddress: destination,
    amountRaw: amount.toString()
  };
}

module.exports.submitSponsoredTransfer = submitSponsoredTransfer;
