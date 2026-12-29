'use strict';

function units(value) {
  const raw = String(value == null || value === '' ? '0' : value);
  if (!/^\d{1,78}$/.test(raw)) throw new Error('INVALID_TREASURY_UNITS');
  return BigInt(raw);
}

function evaluateTreasuryControl(row) {
  const blockers = [];
  if (!row || String(row.controlKey || '') !== 'FUNDB_WITHDRAWAL_TREASURY') {
    return { ready:false, blockers:['TREASURY_CONTROL_NOT_FOUND'] };
  }
  let allocation, paid, reserved, dailyCap, dailyPaid, dailyReserved, weeklyCap, weeklyPaid, weeklyReserved;
  try {
    allocation = units(row.allocationUnits); paid = units(row.paidUnits); reserved = units(row.reservedUnits);
    dailyCap = units(row.dailyCapUnits); dailyPaid = units(row.dailyPaidUnits); dailyReserved = units(row.dailyReservedUnits);
    weeklyCap = units(row.weeklyCapUnits); weeklyPaid = units(row.weeklyPaidUnits); weeklyReserved = units(row.weeklyReservedUnits);
  } catch (_) {
    return { ready:false, blockers:['TREASURY_CONTROL_INVALID'] };
  }
  if (row.featureEnabled !== true) blockers.push('TREASURY_PAUSED');
  if (allocation <= paid + reserved) blockers.push('TREASURY_ALLOCATION_EXHAUSTED');
  if (dailyCap <= dailyPaid + dailyReserved) blockers.push('TREASURY_DAILY_CAP_UNAVAILABLE');
  if (weeklyCap <= weeklyPaid + weeklyReserved) blockers.push('TREASURY_WEEKLY_CAP_UNAVAILABLE');
  return { ready:blockers.length === 0, blockers };
}

module.exports = { evaluateTreasuryControl };
