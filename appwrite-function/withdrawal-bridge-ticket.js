'use strict';

const crypto = require('node:crypto');
const rules = require('./withdrawal-rules');

const VERSION = 1;
const MAX_TTL_MS = 60_000;
const ALLOCATION_WALLET = '0xD4B30732782754F64E52deF847586cffDfB7F115';

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = 401;
  throw error;
}
function canonical(value) {
  return JSON.stringify({
    v: VERSION,
    requestId: value.requestId,
    userId: value.userId,
    destinationAddress: value.destinationAddress.toLowerCase(),
    amountRaw: value.amountRaw,
    chainId: 97,
    tokenContract: rules.CONTRACT_ADDRESS.toLowerCase(),
    sender: ALLOCATION_WALLET.toLowerCase(),
    issuedAt: value.issuedAt,
    expiresAt: value.expiresAt,
    nonce: value.nonce
  });
}
function secretBuffer(secret) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) {
    const error = new Error('Withdrawal bridge authentication is not configured.');
    error.code = 'WITHDRAWAL_BRIDGE_NOT_CONFIGURED';
    error.statusCode = 503;
    throw error;
  }
  return Buffer.from(secret, 'utf8');
}
function createExecutionTicket(input, secret, now = Date.now()) {
  const requestId = String(input.requestId || '');
  const userId = String(input.userId || '');
  if (!/^[a-f0-9]{32}$/.test(requestId) || !userId || userId.length > 128) {
    throw new TypeError('A valid reserved request and authenticated user are required.');
  }
  const destinationAddress = rules.normalizeAddress(input.destinationAddress);
  const amountRaw = String(input.amountRaw || '');
  if (!/^\d{1,78}$/.test(amountRaw) || BigInt(amountRaw) <= 0n) {
    throw new TypeError('A positive exact token amount is required.');
  }
  const issuedAt = Number(now);
  const expiresAt = issuedAt + MAX_TTL_MS;
  const payload = {
    requestId, userId, destinationAddress, amountRaw: BigInt(amountRaw).toString(),
    issuedAt, expiresAt, nonce: crypto.randomBytes(24).toString('base64url')
  };
  const body = Buffer.from(canonical(payload), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', secretBuffer(secret)).update(body).digest('base64url');
  return body + '.' + signature;
}
function verifyExecutionTicket(ticket, secret, now = Date.now()) {
  if (typeof ticket !== 'string' || ticket.length > 4096) fail('INVALID_WITHDRAWAL_TICKET', 'The withdrawal execution ticket is invalid.');
  const parts = ticket.split('.');
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) {
    fail('INVALID_WITHDRAWAL_TICKET', 'The withdrawal execution ticket is invalid.');
  }
  const expected = crypto.createHmac('sha256', secretBuffer(secret)).update(parts[0]).digest();
  let supplied;
  try { supplied = Buffer.from(parts[1], 'base64url'); } catch (_) { fail('INVALID_WITHDRAWAL_TICKET', 'The withdrawal execution ticket is invalid.'); }
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    fail('INVALID_WITHDRAWAL_TICKET', 'The withdrawal execution ticket signature is invalid.');
  }
  let value;
  try { value = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); }
  catch (_) { fail('INVALID_WITHDRAWAL_TICKET', 'The withdrawal execution ticket payload is invalid.'); }
  const timestamp = Number(now);
  if (!value || value.v !== VERSION || !Number.isFinite(value.issuedAt) ||
      !Number.isFinite(value.expiresAt) || value.issuedAt > timestamp + 5000 ||
      value.expiresAt <= timestamp || value.expiresAt - value.issuedAt > MAX_TTL_MS ||
      !/^[a-f0-9]{32}$/.test(String(value.requestId || '')) ||
      !String(value.userId || '') || !/^[0-9]{1,78}$/.test(String(value.amountRaw || '')) ||
      BigInt(value.amountRaw) <= 0n || !/^[A-Za-z0-9_-]{32}$/.test(String(value.nonce || '')) ||
      Number(value.chainId) !== 97 ||
      String(value.tokenContract || '').toLowerCase() !== rules.CONTRACT_ADDRESS.toLowerCase() ||
      String(value.sender || '').toLowerCase() !== ALLOCATION_WALLET.toLowerCase()) {
    fail('EXPIRED_OR_INVALID_WITHDRAWAL_TICKET', 'The withdrawal execution ticket is expired or contains invalid transfer details.');
  }
  try {
    value.destinationAddress = rules.normalizeAddress(value.destinationAddress);
  } catch (_) {
    fail('INVALID_WITHDRAWAL_TICKET', 'The withdrawal destination is invalid.');
  }
  return Object.freeze(value);
}

module.exports = { VERSION, MAX_TTL_MS, ALLOCATION_WALLET, createExecutionTicket, verifyExecutionTicket };
