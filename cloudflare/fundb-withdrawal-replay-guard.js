'use strict';

// Cloudflare Durable Object used by the FundB staging payout Worker.
// The Worker must verify the HMAC execution ticket BEFORE calling this object.
// One object instance serializes claims for a request ID; SQLite provides durable,
// cross-isolate replay protection. A CLAIMED record is never automatically reset:
// an ambiguous Turnkey submission must be reconciled, not blindly resubmitted.

const REQUEST_ID = /^[a-f0-9]{32}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const TX_HASH = /^0x[a-fA-F0-9]{64}$/;

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    }
  });
}

export class FundBWithdrawalReplayGuard {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.ready = ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS withdrawal_execution (
          request_id TEXT PRIMARY KEY,
          ticket_digest TEXT NOT NULL,
          state TEXT NOT NULL CHECK(state IN ('CLAIMED','SUBMITTED','CONFIRMED','FAILED')),
          tx_hash TEXT,
          send_transaction_status_id TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
    });
  }

  async fetch(request) {
    await this.ready;
    if (request.method !== 'POST') return response({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405);
    let input;
    try { input = await request.json(); } catch (_) {
      return response({ ok: false, error: 'INVALID_JSON' }, 400);
    }
    const action = String(input && input.action || '');
    const requestId = String(input && input.requestId || '');
    if (!REQUEST_ID.test(requestId)) return response({ ok: false, error: 'INVALID_REQUEST_ID' }, 400);
    const now = Date.now();

    if (action === 'claim') {
      const digest = String(input.ticketDigest || '');
      if (!DIGEST.test(digest)) return response({ ok: false, error: 'INVALID_TICKET_DIGEST' }, 400);
      this.ctx.storage.sql.exec(
        `INSERT OR IGNORE INTO withdrawal_execution
          (request_id,ticket_digest,state,tx_hash,created_at,updated_at)
          VALUES(?,?,'CLAIMED',NULL,?,?)`,
        requestId, digest, now, now
      );
      const rows = this.ctx.storage.sql.exec(
        'SELECT request_id,ticket_digest,state,tx_hash,send_transaction_status_id FROM withdrawal_execution WHERE request_id=?',
        requestId
      ).toArray();
      const row = rows[0];
      if (!row) return response({ ok: false, error: 'CLAIM_STORE_UNAVAILABLE' }, 503);
      if (row.ticket_digest !== digest) return response({ ok: false, error: 'REQUEST_TICKET_CONFLICT' }, 409);
      if (row.state !== 'CLAIMED') {
        return response({ ok: true, claimed: false, duplicate: true, state: row.state, transactionHash: row.tx_hash || null });
      }
      // Only the first INSERT can own this claim. Existing CLAIMED rows are
      // deliberately not handed out again after retries or Worker restarts.
      const count = this.ctx.storage.sql.exec(
        'SELECT changes() AS changed'
      ).toArray()[0]?.changed;
      return response({ ok: true, claimed: Number(count) === 1, duplicate: Number(count) !== 1, state: 'CLAIMED' });
    }

    if (action === 'submitted') {
      const txHash = String(input.transactionHash || '');
      const statusId = String(input.sendTransactionStatusId || '');
      if (txHash && !TX_HASH.test(txHash)) return response({ ok: false, error: 'INVALID_TRANSACTION_HASH' }, 400);
      if (!txHash && !/^[A-Za-z0-9_-]{8,256}$/.test(statusId)) return response({ ok: false, error: 'INVALID_SEND_TRANSACTION_STATUS_ID' }, 400);
      const result = this.ctx.storage.sql.exec(
        `UPDATE withdrawal_execution SET state='SUBMITTED',tx_hash=?,send_transaction_status_id=?,updated_at=?
         WHERE request_id=? AND state='CLAIMED' AND tx_hash IS NULL AND send_transaction_status_id IS NULL`,
        txHash || null, statusId || null, now, requestId
      );
      if (result.rowsWritten === 1) return response({ ok: true, state: 'SUBMITTED', transactionHash: txHash });
      const rows = this.ctx.storage.sql.exec(
        'SELECT state,tx_hash,send_transaction_status_id FROM withdrawal_execution WHERE request_id=?', requestId
      ).toArray();
      const row = rows[0];
      if (row && row.state === 'SUBMITTED' && ((txHash && String(row.tx_hash).toLowerCase() === txHash.toLowerCase()) || (statusId && row.send_transaction_status_id === statusId))) {
        return response({ ok: true, idempotent: true, state: 'SUBMITTED', transactionHash: row.tx_hash || null, sendTransactionStatusId: row.send_transaction_status_id || null });
      }
      return response({ ok: false, error: 'INVALID_EXECUTION_STATE' }, 409);
    }

    if (action === 'hash') {
      const txHash = String(input.transactionHash || '');
      const statusId = String(input.sendTransactionStatusId || '');
      if (!TX_HASH.test(txHash) || !/^[A-Za-z0-9_-]{8,256}$/.test(statusId)) {
        return response({ ok: false, error: 'INVALID_TRANSACTION_STATUS_UPDATE' }, 400);
      }
      const result = this.ctx.storage.sql.exec(
        `UPDATE withdrawal_execution SET tx_hash=?,updated_at=?
         WHERE request_id=? AND state='SUBMITTED' AND send_transaction_status_id=? AND tx_hash IS NULL`,
        txHash, now, requestId, statusId
      );
      if (result.rowsWritten === 1) return response({ ok: true, state: 'SUBMITTED', transactionHash: txHash });
      const rows = this.ctx.storage.sql.exec(
        'SELECT state,tx_hash,send_transaction_status_id FROM withdrawal_execution WHERE request_id=?', requestId
      ).toArray();
      const row = rows[0];
      if (row && row.state === 'SUBMITTED' &&
          row.send_transaction_status_id === statusId &&
          String(row.tx_hash || '').toLowerCase() === txHash.toLowerCase()) {
        return response({ ok: true, idempotent: true, state: 'SUBMITTED', transactionHash: row.tx_hash });
      }
      return response({ ok: false, error: 'INVALID_EXECUTION_STATE' }, 409);
    }

    if (action === 'provider-failed') {
      const statusId = String(input.sendTransactionStatusId || '');
      if (!/^[A-Za-z0-9_-]{8,256}$/.test(statusId)) {
        return response({ ok: false, error: 'INVALID_SEND_TRANSACTION_STATUS_ID' }, 400);
      }
      const result = this.ctx.storage.sql.exec(
        `UPDATE withdrawal_execution SET state='FAILED',updated_at=?
         WHERE request_id=? AND state='SUBMITTED' AND send_transaction_status_id=? AND tx_hash IS NULL`,
        now, requestId, statusId
      );
      if (result.rowsWritten === 1) return response({ ok: true, state: 'FAILED', providerTerminal: true });
      const rows = this.ctx.storage.sql.exec(
        'SELECT state,send_transaction_status_id,tx_hash FROM withdrawal_execution WHERE request_id=?', requestId
      ).toArray();
      const row = rows[0];
      if (row && row.state === 'FAILED' && row.send_transaction_status_id === statusId && !row.tx_hash) {
        return response({ ok: true, idempotent: true, state: 'FAILED', providerTerminal: true });
      }
      return response({ ok: false, error: 'INVALID_EXECUTION_STATE' }, 409);
    }

    if (action === 'terminal') {
      const outcome = String(input.outcome || '');
      const txHash = String(input.transactionHash || '');
      if (!['CONFIRMED','FAILED'].includes(outcome) || !TX_HASH.test(txHash)) {
        return response({ ok: false, error: 'INVALID_TERMINAL_RESULT' }, 400);
      }
      const result = this.ctx.storage.sql.exec(
        `UPDATE withdrawal_execution SET state=?,updated_at=?
         WHERE request_id=? AND state='SUBMITTED' AND lower(tx_hash)=lower(?) AND tx_hash IS NOT NULL`,
        outcome, now, requestId, txHash
      );
      if (result.rowsWritten === 1) return response({ ok: true, state: outcome });
      const rows = this.ctx.storage.sql.exec(
        'SELECT state,tx_hash FROM withdrawal_execution WHERE request_id=?', requestId
      ).toArray();
      const row = rows[0];
      if (row && row.state === outcome && String(row.tx_hash).toLowerCase() === txHash.toLowerCase()) {
        return response({ ok: true, idempotent: true, state: outcome });
      }
      return response({ ok: false, error: 'INVALID_EXECUTION_STATE' }, 409);
    }

    if (action === 'get') {
      const rows = this.ctx.storage.sql.exec(
        'SELECT request_id,state,tx_hash,send_transaction_status_id,created_at,updated_at FROM withdrawal_execution WHERE request_id=?',
        requestId
      ).toArray();
      return rows.length ? response({ ok: true, record: rows[0] }) : response({ ok: false, error: 'NOT_FOUND' }, 404);
    }

    return response({ ok: false, error: 'UNSUPPORTED_ACTION' }, 400);
  }
}
