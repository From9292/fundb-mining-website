import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { executeFundBWithdrawal, reconcileFundBWithdrawal, verifyExecutionTicket, encodeTransfer } from './fundb-withdrawal-worker-runtime.mjs';

globalThis.crypto ||= webcrypto;
const secret = 'fundb-staging-ticket-secret-at-least-32-bytes';
const destination = '0x1111111111111111111111111111111111111111';
const sender = '0xd4b30732782754f64e52def847586cffdfb7f115';
const token = '0x6903a593920f9aa15d0673048a4d4eb40c5ee827';
const amountRaw = '21000000000000000000';

async function makeTicket(overrides = {}) {
  const now = Date.now();
  const payload = {
    v: 1, requestId: 'a'.repeat(32), userId: 'test-user',
    destinationAddress: destination, amountRaw, chainId: 97,
    tokenContract: token, sender, issuedAt: now, expiresAt: now + 60000,
    nonce: 'A'.repeat(32), ...overrides
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded));
  return encoded + '.' + Buffer.from(signature).toString('base64url');
}
function replayNamespace() {
  const actions = [];
  return {
    actions,
    idFromName: name => ({ name }),
    get: () => ({
      fetch: async (_url, options) => {
        const body = JSON.parse(options.body);
        actions.push(body);
        return Response.json(body.action === 'claim'
          ? { ok: true, claimed: true }
          : { ok: true, state: 'SUBMITTED' });
      }
    })
  };
}

test('verifies canonical HMAC ticket and fixed BSC Testnet payout scope', async () => {
  const ticket = await makeTicket();
  const value = await verifyExecutionTicket(ticket, secret);
  assert.equal(value.chainId, 97);
  assert.equal(value.tokenContract, token);
  assert.equal(value.sender, sender);
  assert.equal(value.amountRaw, amountRaw);
});

test('rejects tampered ticket and wrong chain before any provider call', async () => {
  const ticket = await makeTicket();
  await assert.rejects(() => verifyExecutionTicket(ticket + 'x', secret));
  const wrongChain = await makeTicket({ chainId: 56 });
  await assert.rejects(() => verifyExecutionTicket(wrongChain, secret), { code: 'WITHDRAWAL_TICKET_SCOPE_OR_EXPIRY_INVALID' });
});

test('encodes exact ERC-20 transfer calldata', () => {
  assert.equal(encodeTransfer(destination, amountRaw),
    '0xa9059cbb' + '1'.repeat(40).padStart(64, '0') + BigInt(amountRaw).toString(16).padStart(64, '0'));
});

test('execution remains disabled by default', async () => {
  const request = new Request('https://worker.test/withdrawal/execute', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: await makeTicket() })
  });
  await assert.rejects(() => executeFundBWithdrawal(request, {}, {}), { code: 'WITHDRAWAL_EXECUTION_DISABLED' });
});

test('submits only one approved sponsored FUNDB transfer and records replay state', async () => {
  const namespace = replayNamespace();
  let sent;
  const request = new Request('https://worker.test/withdrawal/execute', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: await makeTicket() })
  });
  const response = await executeFundBWithdrawal(request, {
    FUNDB_WITHDRAWAL_EXECUTION_ENABLED: 'true',
    FUNDB_WITHDRAWAL_BRIDGE_SECRET: secret,
    WITHDRAWAL_REPLAY_GUARD: namespace
  }, {
    resolveTurnkeyIdentity: async () => ({ organizationId: 'test-org' }),
    findAllocationWallet: async () => ({ address: sender, walletAccountId: 'account-1' }),
    turnkeyPost: async (path, body) => {
      assert.equal(path, 'submit/eth_send_transaction');
      sent = body;
      return { activity: { result: { activity: { result: {
        ethSendTransactionResultV2: { sendTransactionStatusId: 'status-id-12345678' }
      } } } } };
    }
  });
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.pending, true);
  assert.equal(body.chainId, 97);
  assert.equal(sent.organizationId, 'test-org');
  assert.equal(sent.parameters.from, sender);
  assert.equal(sent.parameters.caip2, 'eip155:97');
  assert.equal(sent.parameters.sponsor, true);
  assert.deepEqual(sent.parameters.calls, [{
    to: token, value: '0', data: encodeTransfer(destination, amountRaw)
  }]);
  assert.deepEqual(namespace.actions.map(x => x.action), ['claim', 'submitted']);
});

test('reconciles the exact stored Turnkey status ID and persists its transaction hash', async () => {
  const actions = [];
  const namespace = {
    idFromName: name => ({ name }),
    get: () => ({
      fetch: async (_url, options) => {
        const body = JSON.parse(options.body);
        actions.push(body);
        if (body.action === 'get') return Response.json({
          ok: true, record: { request_id: body.requestId, state: 'SUBMITTED',
            send_transaction_status_id: 'status-id-12345678', tx_hash: null }
        });
        if (body.action === 'hash') return Response.json({ ok: true, state: 'SUBMITTED', transactionHash: body.transactionHash });
        return Response.json({ ok: false });
      }
    })
  };
  const request = new Request('https://worker.test/withdrawal/reconcile', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: 'a'.repeat(32), sendTransactionStatusId: 'status-id-12345678' })
  });
  const response = await reconcileFundBWithdrawal(request, {
    FUNDB_WITHDRAWAL_EXECUTION_ENABLED: 'true', WITHDRAWAL_REPLAY_GUARD: namespace
  }, {
    resolveTurnkeyIdentity: async () => ({ organizationId: 'test-org' }),
    turnkeyPost: async (path, body) => {
      assert.equal(path, 'query/get_send_transaction_status');
      assert.equal(body.organizationId, 'test-org');
      return { txStatus: 'INCLUDED', eth: { txHash: '0x' + 'a'.repeat(64) } };
    }
  });
  const result = await response.json();
  assert.equal(result.status, 'INCLUDED');
  assert.equal(result.transactionHash, '0x' + 'a'.repeat(64));
  assert.deepEqual(actions.map(x => x.action), ['get', 'hash']);
});

test('refuses reconciliation when the caller supplies a different Turnkey status ID', async () => {
  let queried = false;
  const namespace = {
    idFromName: name => ({ name }),
    get: () => ({ fetch: async () => Response.json({
      ok: true, record: { state: 'SUBMITTED', send_transaction_status_id: 'status-id-real' }
    }) })
  };
  const request = new Request('https://worker.test/withdrawal/reconcile', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: 'a'.repeat(32), sendTransactionStatusId: 'status-id-forged' })
  });
  await assert.rejects(() => reconcileFundBWithdrawal(request, {
    FUNDB_WITHDRAWAL_EXECUTION_ENABLED: 'true', WITHDRAWAL_REPLAY_GUARD: namespace
  }, {
    resolveTurnkeyIdentity: async () => ({ organizationId: 'test-org' }),
    turnkeyPost: async () => { queried = true; return {}; }
  }), { code: 'WITHDRAWAL_RECONCILIATION_IDENTITY_MISMATCH' });
  assert.equal(queried, false);
});
