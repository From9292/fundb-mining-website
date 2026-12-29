'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  encodeTransfer, extractStatusId, submitSponsoredFundBTransfer, reconcileFundBTransfer
} = require('./fundb-turnkey-withdrawal-executor');

const secret = 'test-secret-with-at-least-thirty-two-bytes';
const destinationAddress = '0x1111111111111111111111111111111111111111';
const verified = {
  requestId: 'a'.repeat(32), userId: 'test-user',
  destinationAddress, amountRaw: '21000000000000000000',
  chainId: 97, tokenContract: '0x6903a593920f9aa15d0673048a4d4eb40c5ee827',
  sender: '0xd4b30732782754f64e52def847586cffdfb7f115'
};

test('encodes an exact ERC-20 transfer for the reserved amount', () => {
  assert.equal(encodeTransfer(destinationAddress, verified.amountRaw),
    '0xa9059cbb' + '1'.repeat(40).padStart(64, '0') +
    BigInt(verified.amountRaw).toString(16).padStart(64, '0'));
  assert.throws(() => encodeTransfer(destinationAddress, '0'));
});

test('extracts the documented Turnkey V2 send status identifier', () => {
  assert.equal(extractStatusId({ activity: { result: { activity: { result: {
    ethSendTransactionResultV2: { sendTransactionStatusId: 'status-id-12345678' }
  } } } } }), 'status-id-12345678');
});

test('fails closed unless the staging executor is explicitly enabled', async () => {
  await assert.rejects(() => submitSponsoredFundBTransfer({
    ticket: 'unused', secret, enabled: false,
    verifyTicket: async () => verified
  }), { code: 'WITHDRAWAL_EXECUTION_DISABLED' });
});

test('submits only the approved SafePal FUNDB transfer and persists status ID', async () => {
  let submittedBody, recorded;
  const result = await submitSponsoredFundBTransfer({
    ticket: 'signed-ticket', secret, enabled: true, organizationId: 'test-org',
    verifyTicket: async () => verified,
    claimReplay: async () => ({ claimed: true }),
    resolveAllocationWallet: async () => ({
      address: verified.sender, walletAccountId: 'wallet-account-test'
    }),
    turnkeyPost: async (path, body) => {
      assert.equal(path, 'submit/eth_send_transaction');
      submittedBody = body;
      return { activity: { result: { activity: { result: {
        ethSendTransactionResultV2: { sendTransactionStatusId: 'status-id-12345678' }
      } } } } };
    },
    recordSubmission: async (ticket, statusId) => { recorded = { ticket, statusId }; }
  });
  assert.equal(submittedBody.type, 'ACTIVITY_TYPE_ETH_SEND_TRANSACTION_V2');
  assert.equal(submittedBody.parameters.from, verified.sender);
  assert.equal(submittedBody.parameters.caip2, 'eip155:97');
  assert.equal(submittedBody.parameters.sponsor, true);
  assert.equal(submittedBody.parameters.calls.length, 1);
  assert.equal(submittedBody.parameters.calls[0].to, verified.tokenContract);
  assert.equal(submittedBody.parameters.calls[0].value, '0');
  assert.equal(submittedBody.parameters.calls[0].data, encodeTransfer(destinationAddress, verified.amountRaw));
  assert.equal(recorded.statusId, 'status-id-12345678');
  assert.equal(result.pending, true);
  assert.equal(result.requestId, verified.requestId);
});

test('never submits if replay claim is not newly acquired', async () => {
  let sent = false;
  await assert.rejects(() => submitSponsoredFundBTransfer({
    ticket: 'signed-ticket', secret, enabled: true, organizationId: 'test-org',
    verifyTicket: async () => verified,
    claimReplay: async () => ({ claimed: false }),
    resolveAllocationWallet: async () => ({ address: verified.sender, walletAccountId: 'wallet' }),
    turnkeyPost: async () => { sent = true; return {}; },
    recordSubmission: async () => {}
  }), { code: 'WITHDRAWAL_REPLAY_ALREADY_CLAIMED' });
  assert.equal(sent, false);
});

test('reconciles Turnkey inclusion and records the transaction hash idempotently', async () => {
  let recorded;
  const result = await reconcileFundBTransfer({
    organizationId: 'test-org',
    sendTransactionStatusId: 'status-id-12345678',
    turnkeyPost: async (path, body) => {
      assert.equal(path, 'query/get_send_transaction_status');
      assert.equal(body.organizationId, 'test-org');
      return { sendTransactionStatus: {
        txStatus: { status: 'INCLUDED' },
        eth: { txHash: '0x' + 'a'.repeat(64) }
      } };
    },
    recordTransactionHash: async (statusId, txHash) => { recorded = { statusId, txHash }; }
  });
  assert.equal(result.included, true);
  assert.equal(result.transactionHash, '0x' + 'a'.repeat(64));
  assert.equal(recorded.statusId, 'status-id-12345678');
});
