'use strict';

const { URLSearchParams } = require('url');

function fail(code, message, statusCode = 503) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  throw error;
}

function queryString(queries, transactionId) {
  const params = new URLSearchParams();
  for (const query of queries || []) params.append('queries[]', JSON.stringify(query));
  if (transactionId) params.set('transactionId', transactionId);
  const suffix = params.toString();
  return suffix ? '?' + suffix : '';
}

function createAppwriteWithdrawalStore({
  request,
  headers,
  databaseId,
  ledgerTableId = 'fundBusers_ledger',
  requestsTableId = 'withdrawal_requests',
  auditTableId = 'mining_audit_log',
  treasuryTableId = 'withdrawal_treasury_control',
  transactionTtlSeconds = 120
}) {
  if (typeof request !== 'function' || !headers || !databaseId) {
    throw new TypeError('A server-side Appwrite request function, admin headers and database ID are required.');
  }

  const tableRowsPath = tableId =>
    '/tablesdb/' + encodeURIComponent(databaseId) + '/tables/' + encodeURIComponent(tableId) + '/rows';

  async function listOne(tableId, queries, transactionId) {
    const result = await request(
      tableRowsPath(tableId) + queryString([...queries, { method: 'limit', values: [1] }], transactionId),
      'GET',
      headers
    );
    return (result.rows || [])[0] || null;
  }

  async function createRow(tableId, rowId, data, transactionId) {
    const suffix = queryString([], transactionId);
    return request(tableRowsPath(tableId) + suffix, 'POST', headers, { rowId, data });
  }

  async function updateRow(tableId, rowId, data, transactionId) {
    const path = tableRowsPath(tableId) + '/' + encodeURIComponent(rowId) + queryString([], transactionId);
    return request(path, 'PATCH', headers, { data });
  }

  async function runSerializable(callback) {
    const created = await request('/tablesdb/transactions', 'POST', headers, { ttl: transactionTtlSeconds });
    const transactionId = created && created.$id;
    if (!transactionId) fail('WITHDRAWAL_TRANSACTION_UNAVAILABLE', 'Appwrite did not create a withdrawal transaction.');

    const ledgerRows = new Map();
    let treasuryRow = null;
    const tx = {
      getRequestByIdempotencyKey: key => listOne(requestsTableId, [
        { method: 'equal', attribute: 'idempotencyKey', values: [key] }
      ], transactionId),

      getLedgerByUserId: async userId => {
        const row = await listOne(ledgerTableId, [
          { method: 'equal', attribute: 'userId', values: [userId] }
        ], transactionId);
        if (row) ledgerRows.set(userId, row);
        return row;
      },

      getTreasuryControl: async rowId => {
        treasuryRow = await listOne(treasuryTableId, [
          { method: 'equal', attribute: 'controlKey', values: [rowId] }
        ], transactionId);
        return treasuryRow;
      },

      updateLedger: async (userId, data) => {
        const row = ledgerRows.get(userId);
        if (!row || !row.$id) fail('WITHDRAWAL_LEDGER_ROW_MISSING', 'The ledger row was not loaded inside the transaction.');
        return updateRow(ledgerTableId, row.$id, data, transactionId);
      },

      updateTreasury: async (_rowId, data) => {
        if (!treasuryRow || !treasuryRow.$id) fail('WITHDRAWAL_TREASURY_ROW_MISSING', 'The treasury control row was not loaded inside the transaction.');
        return updateRow(treasuryTableId, treasuryRow.$id, data, transactionId);
      },

      createWithdrawalRequest: (rowId, data) =>
        createRow(requestsTableId, rowId, data, transactionId),

      createWithdrawalAudit: (rowId, data) =>
        createRow(auditTableId, rowId, data, transactionId)
    };

    let result;
    try {
      result = await callback(tx);
    } catch (error) {
      try {
        await request('/tablesdb/transactions/' + encodeURIComponent(transactionId), 'PATCH', headers, { rollback: true });
      } catch (_) {
        // The original validation/staging error is more useful. An expired transaction
        // is discarded by Appwrite; no uncommitted staged rows are visible.
      }
      throw error;
    }

    try {
      await request('/tablesdb/transactions/' + encodeURIComponent(transactionId), 'PATCH', headers, { commit: true });
      return result;
    } catch (error) {
      if (error && error.statusCode === 409) {
        fail('WITHDRAWAL_TRANSACTION_CONFLICT', 'Another request changed the ledger or treasury at the same time. Retry with the same idempotency key.', 409);
      }
      // A timeout or lost response can occur after the database committed. Never
      // retry the write automatically; the client must retry with the same key.
      fail('WITHDRAWAL_COMMIT_UNKNOWN', 'The withdrawal request outcome is being reconciled. Retry using the same request key; do not create a new one.', 503);
    }
  }

  return { runSerializable };
}

module.exports = { createAppwriteWithdrawalStore, queryString };
