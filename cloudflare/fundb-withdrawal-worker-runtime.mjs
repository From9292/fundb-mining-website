import { FundBWithdrawalReplayGuard } from './fundb-withdrawal-replay-guard.js';

const CHAIN_ID = 97;
const TOKEN = '0x6903a593920f9aa15d0673048a4d4eb40c5ee827';
const SENDER = '0xd4b30732782754f64e52def847586cffdfb7f115';
const TRANSFER = '0xa9059cbb';
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const REQUEST_ID = /^[a-f0-9]{32}$/;

function error(code, status = 503) {
  const e = new Error(code);
  e.code = code;
  e.status = status;
  throw e;
}
function b64urlBytes(value) {
  const normalized = String(value).replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
function b64url(value) {
  let binary = '';
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function canonicalPayload(value) {
  return JSON.stringify({
    v: value.v,
    requestId: value.requestId,
    userId: value.userId,
    destinationAddress: value.destinationAddress,
    amountRaw: value.amountRaw,
    chainId: value.chainId,
    tokenContract: value.tokenContract,
    sender: value.sender,
    issuedAt: value.issuedAt,
    expiresAt: value.expiresAt,
    nonce: value.nonce
  });
}
async function verifyExecutionTicket(ticket, secret, now = Date.now()) {
  if (typeof ticket !== 'string' || ticket.length > 4096 || typeof secret !== 'string' ||
      new TextEncoder().encode(secret).length < 32) error('WITHDRAWAL_TICKET_NOT_CONFIGURED', 503);
  const parts = ticket.split('.');
  if (parts.length !== 2) error('INVALID_WITHDRAWAL_TICKET', 401);
  let payloadBytes, signature;
  try { payloadBytes = b64urlBytes(parts[0]); signature = b64urlBytes(parts[1]); }
  catch { error('INVALID_WITHDRAWAL_TICKET_ENCODING', 401); }
  let value;
  try { value = JSON.parse(new TextDecoder().decode(payloadBytes)); }
  catch { error('INVALID_WITHDRAWAL_TICKET_PAYLOAD', 401); }
  const canonical = canonicalPayload(value);
  if (b64url(new TextEncoder().encode(canonical)) !== parts[0]) error('NON_CANONICAL_WITHDRAWAL_TICKET', 401);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('HMAC', key, signature, new TextEncoder().encode(parts[0]));
  if (!valid) error('INVALID_WITHDRAWAL_TICKET_SIGNATURE', 401);
  if (value.v !== 1 || !REQUEST_ID.test(String(value.requestId || '')) ||
      typeof value.userId !== 'string' || !value.userId ||
      !ADDRESS.test(String(value.destinationAddress || '')) ||
      !/^\d{1,78}$/.test(String(value.amountRaw || '')) || BigInt(value.amountRaw) <= 0n ||
      Number(value.chainId) !== CHAIN_ID ||
      String(value.tokenContract || '').toLowerCase() !== TOKEN ||
      String(value.sender || '').toLowerCase() !== SENDER ||
      !Number.isSafeInteger(value.issuedAt) || !Number.isSafeInteger(value.expiresAt) ||
      value.expiresAt <= now || value.issuedAt > now + 5000 ||
      value.expiresAt - value.issuedAt > 60000 ||
      typeof value.nonce !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(value.nonce)) {
    error('WITHDRAWAL_TICKET_SCOPE_OR_EXPIRY_INVALID', 401);
  }
  return Object.freeze({
    requestId: value.requestId, userId: value.userId,
    destinationAddress: value.destinationAddress,
    amountRaw: BigInt(value.amountRaw).toString(),
    chainId: CHAIN_ID, tokenContract: TOKEN, sender: SENDER,
    expiresAt: value.expiresAt, rawTicket: ticket
  });
}
async function callReplay(env, requestId, body) {
  if (!env.WITHDRAWAL_REPLAY_GUARD) error('WITHDRAWAL_REPLAY_GUARD_NOT_CONFIGURED', 503);
  const id = env.WITHDRAWAL_REPLAY_GUARD.idFromName(requestId);
  const stub = env.WITHDRAWAL_REPLAY_GUARD.get(id);
  const response = await stub.fetch('https://fundb-replay-guard.internal/state', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  const result = await response.json().catch(() => null);
  // A fresh PENDING request has no replay row yet. Treat only the Durable Object's
  // explicit NOT_FOUND as not submitted; every other rejection remains fail-closed.
  if (response.status === 404 && result && result.error === 'NOT_FOUND') {
    return { ok: true, notFound: true, record: null };
  }
  if (!response.ok || !result || result.ok !== true) error('WITHDRAWAL_REPLAY_GUARD_REJECTED', 503);
  return result;
}
function encodeTransfer(destination, amountRaw) {
  if (!ADDRESS.test(destination) || !/^\d{1,78}$/.test(amountRaw) || BigInt(amountRaw) <= 0n || BigInt(amountRaw) >= (1n << 256n)) {
    error('INVALID_WITHDRAWAL_TRANSFER', 400);
  }
  return TRANSFER + destination.slice(2).toLowerCase().padStart(64, '0') +
    BigInt(amountRaw).toString(16).padStart(64, '0');
}
function statusIdFrom(response) {
  const candidates = [
    response?.activity?.result?.activity?.result?.ethSendTransactionResultV2?.sendTransactionStatusId,
    response?.activity?.result?.ethSendTransactionResultV2?.sendTransactionStatusId,
    response?.result?.activity?.result?.ethSendTransactionResultV2?.sendTransactionStatusId
  ];
  return candidates.find(value => typeof value === 'string' && /^[A-Za-z0-9_-]{8,256}$/.test(value)) || '';
}

export async function executeFundBWithdrawal(request, env, deps) {
  if (env.FUNDB_WITHDRAWAL_EXECUTION_ENABLED !== 'true') error('WITHDRAWAL_EXECUTION_DISABLED', 503);
  if (request.method !== 'POST') error('METHOD_NOT_ALLOWED', 405);
  let body;
  try { body = await request.json(); } catch { error('INVALID_JSON', 400); }
  const verified = await verifyExecutionTicket(body.ticket, env.FUNDB_WITHDRAWAL_BRIDGE_SECRET);
  if (typeof deps?.resolveTurnkeyIdentity !== 'function' ||
      typeof deps?.findAllocationWallet !== 'function' ||
      typeof deps?.turnkeyPost !== 'function') error('TURNKEY_EXECUTOR_NOT_CONFIGURED', 503);

  // Read-only preflight happens before consuming the one-time execution claim.
  const identity = await deps.resolveTurnkeyIdentity(env);
  const wallet = await deps.findAllocationWallet(identity.organizationId, env);
  if (!wallet || String(wallet.address || '').toLowerCase() !== SENDER || !wallet.walletAccountId) {
    error('SAFEPAL_ALLOCATION_WALLET_NOT_REGISTERED', 503);
  }

  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verified.rawTicket)));
  const ticketDigest = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
  const claim = await callReplay(env, verified.requestId, {
    action: 'claim', requestId: verified.requestId, ticketDigest
  });
  if (claim.claimed !== true) error('WITHDRAWAL_REPLAY_ALREADY_CLAIMED', 409);

  // A provider timeout after this point is ambiguous. Keep the claim locked;
  // never issue a second send automatically.
  const activity = await deps.turnkeyPost('submit/eth_send_transaction', {
    type: 'ACTIVITY_TYPE_ETH_SEND_TRANSACTION_V2',
    timestampMs: String(Date.now()),
    organizationId: identity.organizationId,
    parameters: {
      from: SENDER,
      caip2: 'eip155:97',
      sponsor: true,
      calls: [{ to: TOKEN, value: '0', data: encodeTransfer(verified.destinationAddress, verified.amountRaw) }]
    }
  }, env);
  const sendTransactionStatusId = statusIdFrom(activity);
  if (typeof sendTransactionStatusId !== 'string' || sendTransactionStatusId.length < 8) {
    error('TURNKEY_SEND_STATUS_ID_MISSING', 502);
  }
  await callReplay(env, verified.requestId, {
    action: 'submitted', requestId: verified.requestId, sendTransactionStatusId
  });
  return Response.json({
    ok: true, submitted: true, pending: true,
    requestId: verified.requestId, sendTransactionStatusId,
    chainId: CHAIN_ID, tokenContract: TOKEN, sender: SENDER,
    destinationAddress: verified.destinationAddress, amountRaw: verified.amountRaw
  }, { headers: { 'cache-control': 'no-store' } });
}


export async function reconcileFundBWithdrawal(request, env, deps) {
  // Reconciliation must remain available while new payout execution is paused.
  // This is status/receipt verification only; it cannot initiate a transfer.
  if (request.method !== 'POST') error('METHOD_NOT_ALLOWED', 405);
  let body;
  try { body = await request.json(); } catch { error('INVALID_JSON', 400); }
  const requestId = String(body.requestId || '');
  const suppliedStatusId = String(body.sendTransactionStatusId || '');
  if (!REQUEST_ID.test(requestId) || (suppliedStatusId && !/^[A-Za-z0-9_-]{8,256}$/.test(suppliedStatusId))) {
    error('INVALID_WITHDRAWAL_RECONCILIATION_REQUEST', 400);
  }
  const record = await callReplay(env, requestId, { action: 'get', requestId });
  if (record.notFound === true) {
    return Response.json({ ok: true, requestId, status: 'PENDING', pending: true,
      notSubmitted: true, transactionHash: null }, { headers: { 'cache-control': 'no-store' } });
  }
  const statusId = String(record.record?.send_transaction_status_id || '');
  if (!record.record || !['SUBMITTED', 'FAILED'].includes(record.record.state) || !/^[A-Za-z0-9_-]{8,256}$/.test(statusId) ||
      (suppliedStatusId && record.record.send_transaction_status_id !== suppliedStatusId)) {
    error('WITHDRAWAL_RECONCILIATION_IDENTITY_MISMATCH', 409);
  }
  if (record.record.state === 'FAILED' && !record.record.tx_hash) {
    return Response.json({ ok: true, requestId, sendTransactionStatusId: statusId,
      status: 'FAILED', transactionHash: null, terminal: true, pending: false,
      providerTerminalFailure: true }, { headers: { 'cache-control': 'no-store' } });
  }
  const identity = await deps.resolveTurnkeyIdentity(env);
  const result = await deps.turnkeyPost('query/get_send_transaction_status', {
    organizationId: identity.organizationId,
    sendTransactionStatusId: statusId
  }, env);
  const statusRecord = result.sendTransactionStatus || result.result?.sendTransactionStatus || result;
  const rawStatus = statusRecord.txStatus?.status || statusRecord.txStatus || statusRecord.status || 'UNKNOWN';
  const status = String(rawStatus).toUpperCase();
  const transactionHash = statusRecord.eth?.txHash || statusRecord.txStatus?.eth?.txHash || statusRecord.transactionHash || null;
  if (status === 'FAILED' && !transactionHash) {
    await callReplay(env, requestId, { action: 'provider-failed', requestId, sendTransactionStatusId: statusId });
  }
  if (transactionHash) {
    if (!/^0x[a-fA-F0-9]{64}$/.test(transactionHash)) error('TURNKEY_INVALID_TRANSACTION_HASH', 502);
    await callReplay(env, requestId, {
      action: 'hash', requestId, sendTransactionStatusId: statusId, transactionHash
    });
  }
  return Response.json({
    ok: true, requestId, sendTransactionStatusId: statusId,
    status, transactionHash, providerTerminalFailure: status === 'FAILED' && !transactionHash,
    terminal: ['INCLUDED', 'FAILED'].includes(status),
    pending: !['INCLUDED', 'FAILED'].includes(status),
    txError: typeof (statusRecord.txError || statusRecord.error) === 'string' ? String(statusRecord.txError || statusRecord.error).slice(0, 240) : null
  }, { headers: { 'cache-control': 'no-store' } });
}


// Read-only recovery audit for the one existing 21 tFUNDB request.
// It never claims or updates the replay guard and never submits a Turnkey activity.
export async function auditOriginalFundBWithdrawal(env, deps) {
  const identity = await deps.resolveTurnkeyIdentity(env);
  const requestId = 'b1b35f87d801768a46d299532a497539';
  const sender = SENDER;
  const destination = '0xeccfc01cbf7dcbfad98f87485361f70c8080e833';
  const amountRaw = '21000000000000000000';
  const calldata = encodeTransfer(destination, amountRaw).toLowerCase();
  const listed = await deps.turnkeyPost('query/list_activities', {
    organizationId: identity.organizationId,
    paginationOptions: { limit: '100' }
  }, env);
  const activities = Array.isArray(listed?.activities) ? listed.activities : [];
  const matching = [];
  for (const item of activities) {
    const type = String(item?.type || '');
    if (!['ACTIVITY_TYPE_ETH_SEND_TRANSACTION_V2','ACTIVITY_TYPE_ETH_SEND_TRANSACTION'].includes(type)) continue;
    let detail = item;
    if (item?.id) {
      const queried = await deps.turnkeyPost('query/get_activity', {
        organizationId: identity.organizationId, activityId: item.id
      }, env);
      detail = queried?.activity || queried?.result?.activity || queried || item;
    }
    const serialized = JSON.stringify(detail?.intent || detail || {}).toLowerCase();
    const fields = {
      sender: serialized.includes(sender),
      chain: serialized.includes('eip155:97'),
      token: serialized.includes(TOKEN),
      destination: serialized.includes(destination.toLowerCase()),
      amount: serialized.includes(calldata)
    };
    if (Object.values(fields).every(Boolean)) {
      const result = detail?.result || {};
      const statusId = statusIdFrom(detail) ||
        result?.ethSendTransactionResultV2?.sendTransactionStatusId ||
        result?.ethSendTransactionResult?.sendTransactionStatusId || '';
      matching.push({
        activityId: String(detail?.id || item?.id || ''),
        type, status: String(detail?.status || item?.status || 'UNKNOWN'),
        sendTransactionStatusId: /^[A-Za-z0-9_-]{8,256}$/.test(String(statusId)) ? String(statusId) : null,
        fields
      });
    }
  }
  return Response.json({
    ok: true, readOnly: true, requestId, network: 'BSC testnet (chain 97)',
    sender, tokenContract: TOKEN, destination, amountRaw,
    scannedActivities: activities.length, scanLimit: 100,
    paginationCursorPresent: !!(listed?.pagination?.next || listed?.next || listed?.nextCursor),
    matchingActivities: matching,
    conclusion: matching.length ? 'EXACT_ACTIVITY_FOUND_RECONCILE_ONLY' : 'NO_MATCH_IN_LATEST_100_ACTIVITIES_NOT_PROOF_OF_ABSENCE'
  }, { headers: { 'cache-control': 'no-store' } });
}

export { FundBWithdrawalReplayGuard, verifyExecutionTicket, encodeTransfer };
