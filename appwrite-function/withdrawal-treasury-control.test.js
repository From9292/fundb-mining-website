'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateTreasuryControl } = require('./withdrawal-treasury-control');

const readyRow = {
  controlKey:'FUNDB_WITHDRAWAL_TREASURY', featureEnabled:true,
  allocationUnits:'1000', paidUnits:'100', reservedUnits:'50',
  dailyCapUnits:'500', dailyPaidUnits:'100', dailyReservedUnits:'50',
  weeklyCapUnits:'900', weeklyPaidUnits:'200', weeklyReservedUnits:'100'
};

test('allows requests only when the treasury is enabled and all allocation and cap headroom is positive', () => {
  assert.deepEqual(evaluateTreasuryControl(readyRow), { ready:true, blockers:[] });
});

test('blocks the current paused zero-allocation treasury', () => {
  const result = evaluateTreasuryControl({
    ...readyRow, featureEnabled:false, allocationUnits:'0',
    dailyCapUnits:'0', weeklyCapUnits:'0'
  });
  assert.equal(result.ready, false);
  assert.deepEqual(result.blockers, [
    'TREASURY_PAUSED','TREASURY_ALLOCATION_EXHAUSTED',
    'TREASURY_DAILY_CAP_UNAVAILABLE','TREASURY_WEEKLY_CAP_UNAVAILABLE'
  ]);
});

test('blocks exhausted allocation, daily cap and weekly cap independently', () => {
  const result = evaluateTreasuryControl({
    ...readyRow, allocationUnits:'150', paidUnits:'100', reservedUnits:'50',
    dailyCapUnits:'150', dailyPaidUnits:'100', dailyReservedUnits:'50',
    weeklyCapUnits:'300', weeklyPaidUnits:'200', weeklyReservedUnits:'100'
  });
  assert.deepEqual(result.blockers, [
    'TREASURY_ALLOCATION_EXHAUSTED','TREASURY_DAILY_CAP_UNAVAILABLE','TREASURY_WEEKLY_CAP_UNAVAILABLE'
  ]);
});

test('fails closed on missing or malformed treasury controls', () => {
  assert.deepEqual(evaluateTreasuryControl(null), { ready:false, blockers:['TREASURY_CONTROL_NOT_FOUND'] });
  assert.deepEqual(evaluateTreasuryControl({ ...readyRow, allocationUnits:'not-a-number' }),
    { ready:false, blockers:['TREASURY_CONTROL_INVALID'] });
});
