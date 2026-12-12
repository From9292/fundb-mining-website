'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleMiningAction } = require('./mining-api');

function mockStore({ sessions = [], ledgers = [] } = {}) {
  const calls = [];
  const request = async (path, method, headers, body) => {
    calls.push({ path, method, body });
    if (path.includes('/transactions') && method === 'POST' && !path.includes('/operations')) return { $id: 'tx-1' };
    if (path.endsWith('/operations')) return { $id: 'tx-1' };
    if (path.endsWith('/tx-1') && method === 'PATCH') return { status: 'committed' };
    if (path.includes('/tables/') && path.endsWith('/rows?queries%5B%5D=%7B%22method%22%3A%22limit%22%2C%22values%22%3A%5B100%5D%7D')) {
      return { rows: path.includes('mining_sessions') ? sessions : ledgers };
    }
    return { rows: [] };
  };
  return { request, calls };
}
test('mining start creates a 24-hour session and atomically stages ledger, session and audit', async () => {
  const store = mockStore();
  const result = await handleMiningAction({ action:'miningStart', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'fundBmining_audit_log'} });
  assert.equal(result.ok, true);
  assert.equal(Date.parse(result.session.endTime)-Date.parse(result.session.startTime), 86400000);
  const ops = store.calls.find(c=>c.path.endsWith('/operations')).body.operations;
  assert.equal(ops.length, 3);
  assert.deepEqual(ops.map(x=>x.action), ['create','create','create']);
});
test('status never invents an active session', async () => {
  const store = mockStore();
  const result = await handleMiningAction({ action:'miningStatus', userId:'user-1', request:store.request,
    databaseId:'fundB_database', headers:{}, tableIds:{sessions:'mining_sessions',ledger:'fundBusers_ledger',audit:'fundBmining_audit_log'} });
  assert.equal(result.session, null);
  assert.equal(result.balance, 0);
});
