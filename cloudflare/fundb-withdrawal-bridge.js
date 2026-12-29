'use strict';

// Worker-side verifier for Appwrite's short-lived withdrawal execution ticket.
// This module intentionally stops after the durable replay claim. It does not
// submit a transaction or change Appwrite balances.
const CHAIN_ID = 97;
const TOKEN = '0x6903a593920f9aa15d0673048a4d4eb40c5ee827';
const SENDER = '0xd4b30732782754f64e52def847586cffdfb7f115';
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const REQUEST_ID = /^[a-f0-9]{32}$/;
const MAX_TTL_MS = 60_000;

function fail(code, status = 401) {
  const error = new Error(code);
  error.code = code;
  error.status = status;
  throw error;
}
function decodeBase64Url(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) fail('INVALID_WITHDRAWAL_TICKET');
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
  let binary;
  try { binary = atob(padded); } catch (_) { fail('INVALID_WITHDRAWAL_TICKET'); }
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
function encodeBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function canonical(value) {
  return JSON.stringify({
    v: 1,
    requestId: value.requestId,
    userId: value.userId,
    destinationAddress: value.destinationAddress.toLowerCase(),
    amountRaw: value.amountRaw,
    chainId: CHAIN_ID,
    tokenContract: TOKEN,
    sender: SENDER,
    issuedAt: value.issuedAt,
    expiresAt: value.expiresAt,
    nonce: value.nonce
  });
}
async function verifyWithdrawalTicket(ticket, secret, now = Date.now()) {
  if (typeof secret !== 'string' || new TextEncoder().encode(secret).length < 32) fail('WITHDRAWAL_BRIDGE_NOT_CONFIGURED', 503);
  if (typeof ticket !== 'string' || ticket.length > 4096) fail('INVALID_WITHDRAWAL_TICKET');
  const parts = ticket.split('.');
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) fail('INVALID_WITHDRAWAL_TICKET');
  const payloadBytes = decodeBase64Url(parts[0]);
  let value;
  try { value = JSON.parse(new TextDecoder().decode(payloadBytes)); } catch (_) { fail('INVALID_WITHDRAWAL_TICKET'); }
  if (!value || value.v !== 1 || !REQUEST_ID.test(String(value.requestId || '')) ||
      typeof value.userId !== 'string' || !value.userId || value.userId.length > 128 ||
      !ADDRESS.test(String(value.destinationAddress || '')) ||
      !/^[0-9]{1,78}$/.test(String(value.amountRaw || '')) || BigInt(value.amountRaw) <= 0n ||
      !Number.isSafeInteger(value.issuedAt) || !Number.isSafeInteger(value.expiresAt) ||
      value.issuedAt > now + 5000 || value.expiresAt <= now ||
      value.expiresAt - value.issuedAt > MAX_TTL_MS ||
      !/^[A-Za-z0-9_-]{32}$/.test(String(value.nonce || '')) ||
      Number(value.chainId) !== CHAIN_ID ||
      String(value.tokenContract || '').toLowerCase() !== TOKEN ||
      String(value.sender || '').toLowerCase() !== SENDER ||
      encodeBase64Url(new TextEncoder().encode(canonical(value))) !== parts[0]) fail('EXPIRED_OR_INVALID_WITHDRAWAL_TICKET');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const signature = decodeBase64Url(parts[1]);
  const valid = await crypto.subtle.verify('HMAC', key, signature, new TextEncoder().encode(parts[0]));
  if (!valid) fail('INVALID_WITHDRAWAL_TICKET_SIGNATURE');
  return Object.freeze({
    requestId: value.requestId,
    userId: value.userId,
    destinationAddress: value.destinationAddress,
    amountRaw: BigInt(value.amountRaw).toString(),
    chainId: CHAIN_ID,
    tokenContract: TOKEN,
    sender: SENDER,
    expiresAt: value.expiresAt,
    rawTicket: ticket
  });
}
async function claimWithdrawalReplay(env, ticket) {
  if (!env || !env.WITHDRAWAL_REPLAY_GUARD) fail('WITHDRAWAL_REPLAY_GUARD_NOT_CONFIGURED', 503);
  const id = env.WITHDRAWAL_REPLAY_GUARD.idFromName(ticket.requestId);
  const stub = env.WITHDRAWAL_REPLAY_GUARD.get(id);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ticket.rawTicket));
  const ticketDigest = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  const response = await stub.fetch('https://fundb-replay-guard.internal/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'claim', requestId: ticket.requestId, ticketDigest })
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || result.ok !== true) fail('WITHDRAWAL_REPLAY_CLAIM_FAILED', 503);
  if (result.claimed !== true) fail('WITHDRAWAL_REPLAY_ALREADY_CLAIMED', 409);
  return result;
}
module.exports = { verifyWithdrawalTicket, claimWithdrawalReplay, CHAIN_ID, TOKEN, SENDER };
