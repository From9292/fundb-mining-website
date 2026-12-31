'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const rules = require('./withdrawal-rules');
const { submitReservedWithdrawal, reconcileReservedWithdrawal } = require('./withdrawal-execution-api');

const ID = 'a'.repeat(32);
const USER = 'user-1';
const STATUS_ID = 'status-id-12345678';
const DEST = '0x1111111111111111111111111111111111111111';
const AMOUNT = (21n * 10n ** 18n).toString();
const SECRET = 'fundb-test-secret-at-least-thirty-two-bytes';
const DB = 'fundB_database';
const TABLES = { ledger:'fundBusers_ledger', withdrawals:'withdrawal_requests', audit:'mining_audit_log' };
const HEADERS = {};
const AUDIT_ID = crypto.createHash('sha256').update('fundb-withdrawal-submitted:' + ID).digest('hex').slice(0,32);

function storeFor(status = 'PENDING') {
  const state = {
    withdrawal: { $id:ID, userId:USER, destinationAddress:DEST, amount:21,
      amountUnits:AMOUNT, status, statusCode:status, bscTestnetTxHash:'',
      chainId:97, tokenContract:rules.CONTRACT_ADDRESS, createdAt:new Date().toISOString(),
      updatedAt:new Date().toISOString(), failureCode:'' },
    ledger: { $id:'ledger-1', userId:USER, testnetBalance:39,
      balanceUnits:(60n*10n**18n).toString(), reservedWithdrawalUnits:AMOUNT,
      activeWithdrawalRequestId:ID, balanceMigrationStatus:'VERIFIED',
      consecutiveDays:7, lastWeeklyWithdrawalAt:null },
    audits: new Map(), operations:new Map(), nextTx:0,
    treasury: { $id:'FUNDB_WITHDRAWAL_TREASURY', controlKey:'FUNDB_WITHDRAWAL_TREASURY', featureEnabled:true, allocationUnits:(1000n*10n**18n).toString(), paidUnits:'0', reservedUnits:AMOUNT, dailyCapUnits:(105n*10n**18n).toString(), dailyPaidUnits:'0', dailyReservedUnits:AMOUNT, weeklyCapUnits:(500n*10n**18n).toString(), weeklyPaidUnits:'0', weeklyReservedUnits:AMOUNT, dailyWindowStart:new Date().toISOString(), weeklyWindowStart:new Date().toISOString() }
  };
  const request = async (path, method, _headers, body) => {
    const rowMatch = path.match(/\/tables\/([^/]+)\/rows\/([^/?]+)/);
    if (method === 'GET' && rowMatch) {
      const table = decodeURIComponent(rowMatch[1]), id = decodeURIComponent(rowMatch[2]);
      if (table === TABLES.withdrawals && id === ID) return state.withdrawal;
      if (table === TABLES.audit) {
        const row = state.audits.get(id);
        if (!row) throw Object.assign(new Error('Not found'), { statusCode:404, type:'row_not_found' });
        return row;
      }
    }
    if (method === 'GET' && path.includes('/tables/' + TABLES.ledger + '/rows?')) return { rows:[state.ledger], total:1 };
    if (method === 'GET' && path.includes('/tables/fundb_withdrawal_treasury/rows/FUNDB_WITHDRAWAL_TREASURY')) return state.treasury;
    if (method === 'GET' && path.includes('/tables/' + TABLES.withdrawals + '/rows?')) return { rows:[], total:0 };
    if (path === '/tablesdb/transactions' && method === 'POST') {
      const id = 'tx-' + (++state.nextTx); state.operations.set(id, []); return { $id:id };
    }
    const ops = path.match(/\/transactions\/(tx-\d+)\/operations$/);
    if (ops && method === 'POST') { state.operations.set(ops[1], body.operations); return { $id:ops[1] }; }
    const tx = path.match(/\/transactions\/(tx-\d+)$/);
    if (tx && method === 'PATCH' && body.commit) {
      for (const op of state.operations.get(tx[1]) || []) {
        if (op.action === 'update' && op.tableId === TABLES.withdrawals) Object.assign(state.withdrawal, op.data);
        if (op.action === 'update' && op.tableId === TABLES.ledger) Object.assign(state.ledger, op.data);
        if (op.action === 'update' && op.tableId === 'fundb_withdrawal_treasury') Object.assign(state.treasury, op.data);
        if (op.action === 'create' && op.tableId === TABLES.audit) {
          if (state.audits.has(op.rowId)) throw Object.assign(new Error('Duplicate audit'), { statusCode:409 });
          state.audits.set(op.rowId, { $id:op.rowId, ...op.data });
        }
      }
      return { status:'committed' };
    }
    if (tx && method === 'PATCH' && body.rollback) return { status:'rolled_back' };
    throw new Error('Unexpected fake Appwrite request: ' + method + ' ' + path);
  };
  return { state, request };
}
const base = store => ({ request:store.request, databaseId:DB, headers:HEADERS, tableIds:TABLES });

test('submits a reserved withdrawal once and atomically records the Turnkey status ID', async () => {
  const store = storeFor();
  let workerCalls = 0;
  const result = await submitReservedWithdrawal({
    ...base(store), requestId:ID, userId:USER, secret:SECRET,
    workerUrl:'https://fundbturnkeystaging.luckyutu9.workers.dev',
    fetchImpl:async (url, init) => {
      workerCalls++;
      assert.equal(url.endsWith('/withdrawal/execute'), true);
      const body = JSON.parse(init.body);
      assert.equal(typeof body.ticket, 'string');
      return Response.json({ ok:true, sendTransactionStatusId:STATUS_ID });
    }
  });
  assert.equal(result.status, 'PROCESSING');
  assert.equal(workerCalls, 1);
  assert.equal(store.state.withdrawal.statusCode, 'PROCESSING');
  const audit = store.state.audits.get(AUDIT_ID);
  assert.equal(audit.eventType, 'WITHDRAWAL_SUBMITTED');
  assert.equal(JSON.parse(audit.eventDetails).sendTransactionStatusId, STATUS_ID);
  await assert.rejects(() => submitReservedWithdrawal({
    ...base(store), requestId:ID, userId:USER, secret:SECRET,
    workerUrl:'https://fundbturnkeystaging.luckyutu9.workers.dev',
    fetchImpl:async () => { workerCalls++; return Response.json({ ok:true, sendTransactionStatusId:STATUS_ID }); }
  }), { code:'WITHDRAWAL_NOT_READY_FOR_EXECUTION' });
  assert.equal(workerCalls, 1, 'a processing request must never be submitted a second time');
});

test('reconciliation releases a reserved balance only for the replay-guarded terminal Turnkey failure', async () => {
  const store = storeFor('PROCESSING');
  store.state.audits.set(AUDIT_ID, {
    $id:AUDIT_ID, userId:USER, eventType:'WITHDRAWAL_SUBMITTED',
    withdrawalRequestId:ID, amountUnits:AMOUNT,
    eventDetails:JSON.stringify({ sendTransactionStatusId:STATUS_ID }),
    timestamp:new Date().toISOString()
  });
  const result = await reconcileReservedWithdrawal({
    ...base(store), requestId:ID, userId:USER,
    workerUrl:'https://fundbturnkeystaging.luckyutu9.workers.dev',
    fetchImpl:async (url, init) => {
      assert.equal(url.endsWith('/withdrawal/reconcile'), true);
      assert.deepEqual(JSON.parse(init.body), { requestId:ID });
      return Response.json({ ok:true, requestId:ID, sendTransactionStatusId:STATUS_ID,
        status:'FAILED', terminal:true, pending:false, providerTerminalFailure:true, transactionHash:null });
    }
  });
  assert.equal(result.status, 'FAILED');
  assert.equal(store.state.withdrawal.failureCode, 'TURNKEY_TERMINAL_FAILURE');
  assert.equal(store.state.ledger.balanceUnits, (60n*10n**18n).toString());
  assert.equal(store.state.ledger.reservedWithdrawalUnits, '0');
  assert.equal(store.state.ledger.activeWithdrawalRequestId, '');
  assert.equal(store.state.ledger.testnetBalance, 60);
});

test('does not settle a provider status that disagrees with the immutable submission audit', async () => {
  const store = storeFor('PROCESSING');
  store.state.audits.set(AUDIT_ID, {
    $id:AUDIT_ID, userId:USER, eventType:'WITHDRAWAL_SUBMITTED',
    withdrawalRequestId:ID, amountUnits:AMOUNT,
    eventDetails:JSON.stringify({ sendTransactionStatusId:STATUS_ID }),
    timestamp:new Date().toISOString()
  });
  await assert.rejects(() => reconcileReservedWithdrawal({
    ...base(store), requestId:ID, userId:USER,
    workerUrl:'https://fundbturnkeystaging.luckyutu9.workers.dev',
    fetchImpl:async () => Response.json({ ok:true, requestId:ID,
      sendTransactionStatusId:'status-id-forged', status:'FAILED', terminal:true,
      pending:false, providerTerminalFailure:true })
  }), { code:'WITHDRAWAL_SUBMISSION_AUDIT_CONFLICT' });
  assert.equal(store.state.withdrawal.statusCode, 'PROCESSING');
  assert.equal(store.state.ledger.testnetBalance, 39);
});
