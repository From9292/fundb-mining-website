'use strict';

const rules = require('./withdrawal-rules');
const { ALLOCATION_WALLET, encodeTransfer } = require('./turnkey-sponsored-payout');

const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const DEFAULT_CONFIRMATIONS = 12;
const HEX_32 = /^0x[0-9a-fA-F]{64}$/;

function reject(code, message) {
  throw Object.assign(new Error(message), { code });
}
function wordAddress(topic) {
  if (typeof topic !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(topic)) return '';
  return '0x' + topic.slice(-40).toLowerCase();
}
function rpcResult(payload, method) {
  if (!payload || payload.error || payload.result === undefined) {
    reject('BSC_RPC_INVALID_RESPONSE', 'The BSC Testnet RPC did not return a valid ' + method + ' result.');
  }
  return payload.result;
}
async function verifyTransferReceipt({
  transactionHash,
  destinationAddress,
  amountRaw,
  fetchImpl = fetch,
  rpcUrls = ['https://bsc-testnet-dataseed.bnbchain.org', 'https://bsc-testnet.bnbchain.org'],
  confirmationsRequired = DEFAULT_CONFIRMATIONS
}) {
  if (!HEX_32.test(String(transactionHash || ''))) reject('INVALID_TRANSACTION_HASH', 'A valid transaction hash is required.');
  const destination = rules.normalizeAddress(destinationAddress).toLowerCase();
  if (typeof amountRaw !== 'string' || !/^\d{1,78}$/.test(amountRaw) || BigInt(amountRaw) <= 0n) {
    reject('INVALID_PAYOUT_AMOUNT', 'A positive integer token amount is required.');
  }
  if (!Number.isInteger(confirmationsRequired) || confirmationsRequired < 1 || confirmationsRequired > 256) {
    reject('INVALID_CONFIRMATION_THRESHOLD', 'The confirmation threshold is invalid.');
  }
  let lastError;
  for (const rpcUrl of rpcUrls) {
    try {
      const call = async (method, params) => {
        const response = await fetchImpl(rpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
        });
        if (!response || !response.ok) reject('BSC_RPC_UNAVAILABLE', 'BSC Testnet RPC is unavailable.');
        return rpcResult(await response.json(), method);
      };
      const chainId = BigInt(await call('eth_chainId', []));
      if (chainId !== BigInt(rules.CHAIN_ID)) reject('WRONG_BLOCKCHAIN', 'Receipt verification is restricted to BSC Testnet (chain 97).');
      const [receipt, transaction] = await Promise.all([
        call('eth_getTransactionReceipt', [transactionHash]),
        call('eth_getTransactionByHash', [transactionHash])
      ]);
      if (!receipt || !transaction) return { verified: false, pending: true, reason: 'RECEIPT_NOT_AVAILABLE' };
      const expectedInput = encodeTransfer(destination, amountRaw).toLowerCase();
      if (String(receipt.to || '').toLowerCase() !== rules.CONTRACT_ADDRESS.toLowerCase() ||
          String(receipt.from || '').toLowerCase() !== ALLOCATION_WALLET.toLowerCase() ||
          String(transaction.to || '').toLowerCase() !== rules.CONTRACT_ADDRESS.toLowerCase() ||
          String(transaction.from || '').toLowerCase() !== ALLOCATION_WALLET.toLowerCase() ||
          BigInt(transaction.value || '0x0') !== 0n ||
          String(transaction.input || transaction.data || '').toLowerCase() !== expectedInput) {
        reject('RECEIPT_SENDER_OR_CONTRACT_MISMATCH', 'The transaction does not match the approved SafePal-to-FUNDB transfer.');
      }
      const receiptStatus = String(receipt.status || '').toLowerCase();
      if (receiptStatus === '0x0') {
        return { verified: true, failed: true, receiptFailed: true, chainId: rules.CHAIN_ID,
          tokenContract: rules.CONTRACT_ADDRESS, sender: ALLOCATION_WALLET,
          destinationAddress: destination, amountRaw: BigInt(amountRaw).toString(), transactionHash,
          reason: 'TRANSACTION_REVERTED' };
      }
      if (receiptStatus !== '0x1') return { verified: false, pending: true, reason: 'TRANSACTION_STATUS_PENDING' };
      const matches = (Array.isArray(receipt.logs) ? receipt.logs : []).filter(log =>
        String(log.address || '').toLowerCase() === rules.CONTRACT_ADDRESS.toLowerCase() &&
        Array.isArray(log.topics) && String(log.topics[0] || '').toLowerCase() === TRANSFER_TOPIC &&
        wordAddress(log.topics[1]) === ALLOCATION_WALLET.toLowerCase() &&
        wordAddress(log.topics[2]) === destination &&
        typeof log.data === 'string' && /^0x[0-9a-fA-F]{64}$/.test(log.data) &&
        BigInt(log.data) === BigInt(amountRaw)
      );
      if (matches.length !== 1) reject('TRANSFER_EVENT_MISMATCH', 'The confirmed receipt does not contain exactly one matching FUNDB Transfer event.');
      const receiptBlock = BigInt(receipt.blockNumber);
      const head = BigInt(await call('eth_blockNumber', []));
      const confirmations = head >= receiptBlock ? Number(head - receiptBlock + 1n) : 0;
      if (confirmations < confirmationsRequired) {
        return { verified: false, pending: true, reason: 'CONFIRMATIONS_PENDING', confirmations, confirmationsRequired };
      }
      return {
        verified: true,
        chainId: rules.CHAIN_ID,
        tokenContract: rules.CONTRACT_ADDRESS,
        sender: ALLOCATION_WALLET,
        destinationAddress: destination,
        amountRaw: BigInt(amountRaw).toString(),
        transactionHash,
        blockNumber: receipt.blockNumber,
        confirmations
      };
    } catch (error) {
      if (['WRONG_BLOCKCHAIN', 'RECEIPT_SENDER_OR_CONTRACT_MISMATCH', 'TRANSFER_EVENT_MISMATCH',
        'INVALID_TRANSACTION_HASH', 'INVALID_PAYOUT_AMOUNT', 'INVALID_CONFIRMATION_THRESHOLD'].includes(error.code)) throw error;
      lastError = error;
    }
  }
  throw lastError || Object.assign(new Error('No BSC Testnet RPC endpoint was available.'), { code: 'BSC_RPC_UNAVAILABLE' });
}

module.exports = { TRANSFER_TOPIC, DEFAULT_CONFIRMATIONS, verifyTransferReceipt };
