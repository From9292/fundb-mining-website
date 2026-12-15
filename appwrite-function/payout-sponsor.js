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

module.exports = { rpcRequest, inspectSponsor, addressWord };
