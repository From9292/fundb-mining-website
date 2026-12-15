'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const w = require('./withdrawal-rules');

const now = new Date('2026-12-15T09:00:00.000Z');
const weekAgo = new Date(now.getTime() - w.WEEK_MS).toISOString();
const eligible = { requestedAmount:'21', ledgerBalance:'1000', consecutiveDays:7, lastClaimAt:new Date(now.getTime()-60*60*1000).toISOString(), now };

test('converts exact 18-decimal token units without floating point', () => {
  assert.equal(w.parseUnits('21.000000000000000001').toString(), '21000000000000000001');
  assert.equal(w.formatUnits(21000000000000000001n), '21.000000000000000001');
});
test('rejects malformed, negative, exponent and over-precision amounts', () => {
  for (const value of ['-1','1e3','1.0000000000000000001','NaN','']) {
    assert.throws(() => w.parseUnits(value), { code:'INVALID_TOKEN_AMOUNT' });
  }
});
test('requires seven consecutive main mining days', () => {
  assert.equal(w.evaluateRequest({...eligible, consecutiveDays:6}).code, 'MINING_STREAK_INCOMPLETE');
});
test('requires a full seven-day withdrawal cooldown', () => {
  assert.equal(w.evaluateRequest({...eligible, lastWeeklyWithdrawalAt:new Date(now.getTime()-w.WEEK_MS+1).toISOString()}).code,
    'WEEKLY_WITHDRAWAL_COOLDOWN');
});
test('rejects a future previous withdrawal timestamp', () => {
  assert.equal(w.evaluateRequest({...eligible, lastWeeklyWithdrawalAt:new Date(now.getTime()+1).toISOString()}).code,
    'WEEKLY_WITHDRAWAL_COOLDOWN');
});
test('enforces the 21 FUNDB minimum and 105 FUNDB maximum', () => {
  assert.equal(w.evaluateRequest({...eligible, requestedAmount:'20.999'}).code, 'WITHDRAWAL_BELOW_MINIMUM');
  assert.equal(w.evaluateRequest({...eligible, requestedAmount:'105.000000000000000001'}).code, 'WITHDRAWAL_ABOVE_WEEKLY_MAXIMUM');
  assert.equal(w.evaluateRequest({...eligible, requestedAmount:'105'}).accepted, true);
});
test('reserves balance without deducting it and accounts for existing reservations', () => {
  const result = w.evaluateRequest({...eligible, requestedAmount:'21', ledgerBalance:'100', reservedBalance:'79000000000000000000'});
  assert.equal(result.accepted, true);
  assert.equal(result.reservedAfterUnits, '100000000000000000000');
  assert.equal(result.availableAfterUnits, '0');
});
test('does not permit concurrent reservations to exceed available balance snapshot', () => {
  assert.equal(w.evaluateRequest({...eligible, requestedAmount:'21', ledgerBalance:'30', reservedBalance:'10000000000000000000'}).code,
    'INSUFFICIENT_AVAILABLE_BALANCE');
});
test('only permits documented status transitions', () => {
  assert.equal(w.transitionStatus(w.STATUS.PENDING, w.STATUS.PENDING_SPONSOR_FUNDS).to, w.STATUS.PENDING_SPONSOR_FUNDS);
  assert.throws(() => w.transitionStatus(w.STATUS.CONFIRMED, w.STATUS.PROCESSING), { code:'INVALID_WITHDRAWAL_TRANSITION' });
});
test('cannot confirm without successful receipt and transaction hash', () => {
  assert.throws(() => w.transitionStatus(w.STATUS.PROCESSING, w.STATUS.CONFIRMED, {}), { code:'UNCONFIRMED_BLOCKCHAIN_TRANSFER' });
});
test('confirmation must match exact approved chain and token contract', () => {
  const evidence = { receiptStatus:1, transactionHash:'0x'+'a'.repeat(64), chainId:97,
    contractAddress:'0x6903A593920F9aA15D0673048A4D4eb40c5eE827' };
  assert.equal(w.transitionStatus(w.STATUS.PROCESSING, w.STATUS.CONFIRMED, evidence).to, w.STATUS.CONFIRMED);
  assert.throws(() => w.transitionStatus(w.STATUS.PROCESSING, w.STATUS.CONFIRMED, {...evidence, chainId:56}),
    { code:'WRONG_TOKEN_NETWORK' });
  assert.throws(() => w.transitionStatus(w.STATUS.PROCESSING, w.STATUS.CONFIRMED, {...evidence, contractAddress:'0x'+'b'.repeat(40)}),
    { code:'WRONG_TOKEN_NETWORK' });
});
test('sponsor with zero gas pauses instead of attempting a transfer', () => {
  const result = w.canSubmitPayout({ sponsorGasWei:'0', minimumGasWei:'100', sponsorTokenUnits:'999999999999999999999',
    amountUnits:'21000000000000000000', allocatedTokenUnits:'1000000000000000000000',
    paidTokenUnits:'0', reservedTokenUnits:'0', dailyRemainingUnits:'100000000000000000000',
    weeklyRemainingUnits:'100000000000000000000' });
  assert.equal(result.allowed, false);
  assert.equal(result.status, w.STATUS.PENDING_SPONSOR_FUNDS);
  assert.equal(result.reason, 'SPONSOR_GAS_LOW');
});
test('payout allocation, daily and weekly limits are independent hard stops', () => {
  const base = { sponsorGasWei:'1000', minimumGasWei:'100', sponsorTokenUnits:'1000000000000000000000',
    amountUnits:'21000000000000000000', allocatedTokenUnits:'100000000000000000000',
    paidTokenUnits:'90000000000000000000', reservedTokenUnits:'0', dailyRemainingUnits:'999999999999999999999',
    weeklyRemainingUnits:'999999999999999999999' };
  assert.equal(w.canSubmitPayout(base).reason, 'PAYOUT_ALLOCATION_EXCEEDED');
  assert.equal(w.canSubmitPayout({...base, paidTokenUnits:'0', dailyRemainingUnits:'1'}).reason, 'DAILY_PAYOUT_LIMIT_REACHED');
  assert.equal(w.canSubmitPayout({...base, paidTokenUnits:'0', dailyRemainingUnits:'999999999999999999999', weeklyRemainingUnits:'1'}).reason,
    'WEEKLY_PAYOUT_LIMIT_REACHED');
});
test('token reserve must cover the payout amount', () => {
  const result = w.canSubmitPayout({ sponsorGasWei:'1000', minimumGasWei:'100', sponsorTokenUnits:'1',
    amountUnits:'21000000000000000000', allocatedTokenUnits:'100000000000000000000',
    paidTokenUnits:'0', reservedTokenUnits:'0', dailyRemainingUnits:'100000000000000000000',
    weeklyRemainingUnits:'100000000000000000000' });
  assert.equal(result.reason, 'SPONSOR_TOKEN_RESERVE_LOW');
});

test('requires a fresh main-mining claim within the 24-hour continuation window', () => {
  assert.equal(w.evaluateRequest({...eligible, lastClaimAt:null}).code, 'MINING_STREAK_STALE');
  assert.equal(w.evaluateRequest({...eligible, lastClaimAt:new Date(now.getTime()-w.WEEK_MS).toISOString()}).code, 'MINING_STREAK_STALE');
  assert.equal(w.evaluateRequest({...eligible, lastClaimAt:new Date(now.getTime()+1).toISOString()}).code, 'MINING_STREAK_STALE');
});
