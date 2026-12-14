'use strict';

// Authenticated FundB mining handlers. Server time and reward amounts are
// authoritative. Session, ledger and audit writes commit in one TablesDB transaction.
const crypto = require('node:crypto');
const rules = require('./mining-rules');

const SESSION_REWARD = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

function fail(code, message, statusCode = 400, diagnostics = null) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  if (diagnostics) error.diagnostics = diagnostics;
  throw error;
}
function rowPath(databaseId, tableId) {
  return '/tablesdb/' + encodeURIComponent(databaseId) + '/tables/' +
    encodeURIComponent(tableId) + '/rows';
}
function qs(queries) {
  return queries.map(q => 'queries[]=' + encodeURIComponent(JSON.stringify(q))).join('&');
}
async function listUserRows(request, path, headers, attribute, userId) {
  const queries = [
    { method: 'equal', attribute, values: [userId] },
    { method: 'limit', values: [100] }
  ];
  const result = await request(path + '?' + qs(queries), 'GET', headers);
  const rows = result.rows || [];
  if (Number(result.total) > 100 || rows.length > 100) {
    fail('MINING_USER_ROW_LIMIT', 'This account has too many mining records for a safe operation. Mining is paused.', 503);
  }
  if (rows.some(row => String(row[attribute] || '') !== userId)) {
    fail('MINING_QUERY_SCOPE_MISMATCH', 'The mining database returned a row outside the authenticated account scope.', 503);
  }
  return rows;
}
function stableLedgerId(userId) {
  return crypto.createHash('sha256').update('fundb-ledger:' + userId).digest('hex').slice(0, 32);
}
function deterministicSessionId(userId, timestamp) {
  return crypto.createHash('sha256')
    .update('fundb-session-start:' + userId + ':' + Math.floor(timestamp / DAY_MS))
    .digest('hex').slice(0, 32);
}
function claimAuditId(sessionId) {
  return crypto.createHash('sha256').update('fundb-session-claim:' + sessionId).digest('hex').slice(0, 32);
}
function sessionMatchesLedger(session, ledger) {
  if (!session || !ledger) return false;
  const start = Date.parse(session.start_time || '');
  const end = Date.parse(session.end_time || '');
  return Number.isFinite(start) && Number.isFinite(end) &&
    end - start === DAY_MS &&
    Date.parse(ledger.sessionStartTime || '') === start &&
    Date.parse(ledger.sessionEndTime || '') === end;
}
async function transact(request, headers, operations) {
  const tx = await request('/tablesdb/transactions', 'POST', headers, { ttl: 60 });
  const transactionId = tx.$id;
  if (!transactionId) fail('MINING_TRANSACTION_UNAVAILABLE', 'Secure mining transaction could not be created.', 503);
  try {
    await request('/tablesdb/transactions/' + encodeURIComponent(transactionId) + '/operations',
      'POST', headers, { operations });
    await request('/tablesdb/transactions/' + encodeURIComponent(transactionId),
      'PATCH', headers, { commit: true });
  } catch (error) {
    try {
      await request('/tablesdb/transactions/' + encodeURIComponent(transactionId),
        'PATCH', headers, { rollback: true });
    } catch (_) {}
    throw error;
  }
}

async function handleMiningAction({ action, userId, request, databaseId, headers, tableIds, now: suppliedNow }) {
  if (!userId || typeof userId !== 'string') fail('AUTH_REQUIRED', 'Sign in to FundB before using mining.', 401);
  const sessionsPath = rowPath(databaseId, tableIds.sessions);
  const ledgerPath = rowPath(databaseId, tableIds.ledger);
  const auditPath = rowPath(databaseId, tableIds.audit);
  const now = suppliedNow ? new Date(suppliedNow) : new Date();
  if (!Number.isFinite(now.getTime())) fail('INVALID_SERVER_TIME', 'The server clock is unavailable. Mining is paused.', 503);
  const nowIso = now.toISOString();

  // Read every session for this authenticated storage identity. Filtering only
  // by status=active is unsafe: old rows can remain active after end_time.
  const [userSessions, userLedgers] = await Promise.all([
    listUserRows(request, sessionsPath, headers, 'user_id', userId),
    listUserRows(request, ledgerPath, headers, 'userId', userId)
  ]);
  if (userLedgers.length > 1) {
    fail('DUPLICATE_MINING_LEDGER', 'More than one mining ledger exists for this account. Mining is paused to protect the balance.', 409);
  }
  const ledger = userLedgers[0] || null;
  const activeRows = userSessions.filter(row => String(row.status || '').toLowerCase() === 'active');
  let activeSession = null;

  const pointerStart = ledger ? Date.parse(ledger.sessionStartTime || '') : NaN;
  const pointerEnd = ledger ? Date.parse(ledger.sessionEndTime || '') : NaN;
  const hasLedgerPointer = Boolean(ledger && ledger.sessionStartTime && ledger.sessionEndTime);
  if (ledger && (ledger.sessionStartTime || ledger.sessionEndTime) &&
      (!Number.isFinite(pointerStart) || !Number.isFinite(pointerEnd) || pointerEnd - pointerStart !== DAY_MS)) {
    fail('INVALID_LEDGER_TIMESTAMP', 'The saved mining ledger session timestamps are invalid. Mining is paused.', 409);
  }

  if (hasLedgerPointer) {
    const matches = activeRows.filter(row =>
      Date.parse(row.start_time || '') === pointerStart &&
      Date.parse(row.end_time || '') === pointerEnd);
    if (matches.length > 1) {
      fail('DUPLICATE_LEDGER_SESSION', 'Multiple active session rows match this account ledger. Mining is paused.', 409);
    }
    if (matches.length === 1) {
      const candidate = matches[0];
      const start = Date.parse(candidate.start_time || '');
      const end = Date.parse(candidate.end_time || '');
      if (!Number.isFinite(start) || !Number.isFinite(end) || end - start !== DAY_MS ||
          start > now.getTime() || String(candidate.user_id || '') !== userId) {
        fail('INVALID_MINING_SESSION', 'The saved mining session is invalid. No reward was issued.', 409);
      }
      const lastClaim = Date.parse(ledger.lastClaimAt || '');
      // Some old clients left a claimed session marked active. A server ledger
      // claim timestamp at/after its end proves it is already completed.
      if (!(Number.isFinite(lastClaim) && lastClaim >= end)) {
        if (Number(candidate.reward_points || 0) !== 0) {
          fail('SESSION_ALREADY_REWARDED', 'This session already contains a reward and cannot be claimed again.', 409);
        }
        activeSession = candidate;
      }
    } else {
      const lastClaim = Date.parse(ledger.lastClaimAt || '');
      if (!(Number.isFinite(lastClaim) && lastClaim >= pointerEnd)) {
        fail('SESSION_LEDGER_MISMATCH', 'The ledger points to a mining session that cannot be verified. Mining is paused.', 409);
      }
    }
  }

  // A currently running row without a matching ledger pointer is not safe to
  // adopt or overwrite. Expired legacy rows without a ledger pointer are stale:
  // they remain untouched and cannot block a new session or create a reward.
  const unpointedLiveRows = activeRows.filter(row => {
    const start = Date.parse(row.start_time || '');
    const end = Date.parse(row.end_time || '');
    return Number.isFinite(start) && Number.isFinite(end) &&
      start <= now.getTime() && end > now.getTime() &&
      !(hasLedgerPointer && start === pointerStart && end === pointerEnd);
  });
  if (!activeSession && unpointedLiveRows.length) {
    fail('SESSION_LEDGER_MISMATCH', 'A running mining session has no matching account ledger. Mining is paused to protect the balance.', 409);
  }

  if (action === 'miningStatus') {
    const balance = ledger ? Number(ledger.testnetBalance || 0) : 0;
    if (!Number.isFinite(balance) || balance < 0) fail('INVALID_MINING_BALANCE', 'The saved mining balance is invalid; mining is paused.', 409);
    const startMs = activeSession ? Date.parse(activeSession.start_time) : 0;
    const endMs = activeSession ? Date.parse(activeSession.end_time) : 0;
    const remainingMs = activeSession ? Math.max(0, endMs - now.getTime()) : 0;
    return {
      ok: true,
      serverTime: nowIso,
      balance: Number(balance.toFixed(2)),
      consecutiveDays: ledger ? Number(ledger.consecutiveDays || 0) : 0,
      session: activeSession ? {
        id: activeSession.$id,
        status: 'active',
        startTime: activeSession.start_time,
        endTime: activeSession.end_time,
        remainingMs,
        claimable: remainingMs === 0
      } : null,
      rewardsEnabled: true
    };
  }

  if (action === 'miningStart') {
    if (activeSession) {
      const existingStart = Date.parse(activeSession.start_time || '');
      const existingEnd = Date.parse(activeSession.end_time || '');
      if (existingEnd > now.getTime() &&
          String(activeSession.user_id || '') === userId &&
          deterministicSessionId(userId, existingStart) === activeSession.$id &&
          sessionMatchesLedger(activeSession, ledger)) {
        return {
          ok: true, started: false, idempotent: true, serverTime: nowIso,
          balance: Number(ledger.testnetBalance || 0),
          session: { id: activeSession.$id, status: 'active',
            startTime: activeSession.start_time, endTime: activeSession.end_time,
            remainingMs: Math.max(0, existingEnd - now.getTime()), claimable: false }
        };
      }
      if (existingEnd <= now.getTime()) {
        fail('SESSION_CLAIM_REQUIRED', 'Your completed 24-hour mining session must be claimed before a new session can start.', 409);
      }
      fail('SESSION_ALREADY_ACTIVE', 'A different or unverifiable 24-hour mining session is already active. No new session was created.', 409);
    }
    if (ledger && ledger.sessionEndTime) {
      const previousEnd = Date.parse(ledger.sessionEndTime);
      if (!Number.isFinite(previousEnd)) fail('INVALID_LEDGER_TIMESTAMP', 'The saved mining ledger timestamp is invalid; mining is paused.', 409);
      if (previousEnd > now.getTime()) fail('SESSION_ALREADY_ACTIVE', 'Your 24-hour mining session is already active.', 409);
    }

    const streakDecision = rules.getSessionStartDecision({
      consecutiveDays: ledger ? Number(ledger.consecutiveDays || 0) : 0,
      lastClaimAt: ledger ? ledger.lastClaimAt || null : null,
      now
    });
    if (!streakDecision.allowed) {
      fail(streakDecision.reason || 'MINING_START_REJECTED',
        'The saved mining streak has an invalid future timestamp. Mining is paused.', 409);
    }

    // Same account + UTC day yields the same unique session row ID. Concurrent
    // starts therefore contend on one create operation inside the transaction.
    const sessionId = deterministicSessionId(userId, now.getTime());
    const startTime = nowIso;
    const endTime = new Date(now.getTime() + DAY_MS).toISOString();
    const ledgerData = { sessionStartTime: startTime, sessionEndTime: endTime };
    const operations = [];
    let responseBalance = ledger ? Number(ledger.testnetBalance || 0) : 0;
    if (ledger) {
      operations.push({ action: 'update', databaseId, tableId: tableIds.ledger,
        rowId: ledger.$id, data: ledgerData });
    } else {
      const ledgerId = stableLedgerId(userId);
      operations.push({ action: 'create', databaseId, tableId: tableIds.ledger,
        rowId: ledgerId,
        data: { userId, testnetBalance: 0, consecutiveDays: 0,
          totalQualifiedCycles: 0, adCompletionsToday: 0, ...ledgerData } });
    }
    operations.push({ action: 'create', databaseId, tableId: tableIds.sessions,
      rowId: sessionId,
      data: { user_id: userId, start_time: startTime, end_time: endTime,
        status: 'active', reward_points: 0, duration_hours: 24 } });
    operations.push({ action: 'create', databaseId, tableId: tableIds.audit,
      rowId: crypto.createHash('sha256').update('fundb-session-start:' + sessionId).digest('hex').slice(0, 32),
      data: { userId, eventType: 'SESSION_START', amount: 0, timestamp: nowIso } });

    try {
      await transact(request, headers, operations);
    } catch (writeError) {
      // Only return success after a read-back proves the exact session and
      // ledger pointer were committed. Otherwise preserve the original failure.
      try {
        const [savedSessions, savedLedgers] = await Promise.all([
          listUserRows(request, sessionsPath, headers, 'user_id', userId),
          listUserRows(request, ledgerPath, headers, 'userId', userId)
        ]);
        const savedLedger = savedLedgers.length === 1 ? savedLedgers[0] : null;
        const savedSession = savedSessions.find(row => row.$id === sessionId && row.status === 'active');
        if (savedSession && String(savedSession.user_id || '') === userId &&
            savedSession.start_time === startTime && savedSession.end_time === endTime &&
            sessionMatchesLedger(savedSession, savedLedger)) {
          return { ok: true, started: false, idempotent: true, serverTime: new Date().toISOString(),
            balance: Number(savedLedger.testnetBalance || 0),
            session: { id: sessionId, status: 'active', startTime, endTime,
              remainingMs: Math.max(0, Date.parse(endTime) - Date.now()), claimable: false } };
        }
      } catch (_) {}
      throw writeError;
    }
    return { ok: true, started: true, serverTime: nowIso, balance: responseBalance,
      session: { id: sessionId, status: 'active', startTime, endTime,
        remainingMs: DAY_MS, claimable: false } };
  }

  if (action === 'miningClaim') {
    if (!activeSession) fail('NO_CLAIMABLE_SESSION', 'There is no verified mining session to claim. No reward was issued.', 409);
    if (!ledger) fail('MINING_LEDGER_MISSING', 'The mining ledger is missing; no reward was issued.', 409);
    if (Date.parse(activeSession.end_time || '') > now.getTime()) {
      fail('SESSION_NOT_EXPIRED', 'Your 24-hour mining session has not finished yet.', 409);
    }
    const decision = rules.completeMainMiningCycle({
      consecutiveDays: Number(ledger.consecutiveDays || 0),
      lastClaimAt: ledger.lastClaimAt || null,
      sessionStartTime: activeSession.start_time,
      now
    });
    if (!decision.accepted) {
      const messages = {
        SESSION_NOT_EXPIRED: 'Your 24-hour mining session has not finished yet.',
        SESSION_START_IN_FUTURE: 'This session has a future start time and cannot be claimed.',
        LAST_CLAIM_IN_FUTURE: 'The saved previous claim time is invalid; mining is paused.',
        SESSION_STARTED_BEFORE_PREVIOUS_CLAIM: 'This session overlaps a previous claim and cannot be claimed.'
      };
      fail(decision.code, messages[decision.code] || 'This mining session cannot be claimed.', 409);
    }
    const oldBalance = Number(ledger.testnetBalance || 0);
    if (!Number.isFinite(oldBalance) || oldBalance < 0) fail('INVALID_MINING_BALANCE', 'The saved mining balance is invalid; no reward was issued.', 409);

    const auditId = claimAuditId(activeSession.$id);
    const auditRows = await listUserRows(request, auditPath, headers, 'userId', userId);
    if (auditRows.some(row => row.$id === auditId)) {
      fail('SESSION_ALREADY_CLAIMED', 'This mining session has already been claimed. No additional reward was issued.', 409);
    }
    const nextBalance = Number((oldBalance + SESSION_REWARD).toFixed(2));
    const operations = [
      { action: 'update', databaseId, tableId: tableIds.sessions,
        rowId: activeSession.$id, data: { status: 'completed', reward_points: SESSION_REWARD } },
      { action: 'update', databaseId, tableId: tableIds.ledger,
        rowId: ledger.$id, data: { testnetBalance: nextBalance,
          consecutiveDays: decision.consecutiveDays,
          totalQualifiedCycles: Number(ledger.totalQualifiedCycles || 0) + 1,
          lastClaimAt: nowIso } },
      { action: 'create', databaseId, tableId: tableIds.audit,
        rowId: auditId,
        data: { userId, eventType: 'SESSION_CLAIM', amount: SESSION_REWARD, timestamp: nowIso } }
    ];
    await transact(request, headers, operations);
    return { ok: true, claimed: true, amount: SESSION_REWARD, asset: 'tFUNDB',
      balance: nextBalance, consecutiveDays: decision.consecutiveDays,
      withdrawalStreakComplete: decision.withdrawalStreakComplete,
      serverTime: nowIso, session: null };
  }
  fail('UNSUPPORTED_ACTION', 'This FundB mining action is not available.');
}

module.exports = { handleMiningAction };
