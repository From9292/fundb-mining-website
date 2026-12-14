'use strict';

// Authenticated FundB mining handlers. All timestamps and reward amounts are
// derived on the server. Writes spanning session, ledger and audit rows commit
// in one Appwrite TablesDB transaction.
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
async function listUserRows(request, path, headers, attribute, userId, extraQueries = []) {
  // Never scan the shared table. Every read is scoped to the verified,
  // server-derived storage identity and depends on the corresponding Appwrite
  // query index. If the index/schema is missing, Appwrite rejects the read and
  // the caller fails closed rather than falling back to a global scan.
  const queries = [
    { method: 'equal', attribute, values: [userId] },
    ...extraQueries,
    { method: 'limit', values: [100] }
  ];
  const result = await request(path + '?' + qs(queries), 'GET', headers);
  const rows = result.rows || [];
  if (Number(result.total) > 100) {
    fail('MINING_USER_ROW_LIMIT', 'This account has too many mining records for safe automatic recovery. No changes were made.', 503);
  }
  if (rows.some(row => String(row[attribute] || '') !== userId)) {
    fail('MINING_QUERY_SCOPE_MISMATCH', 'The mining database returned a row outside the authenticated account scope.', 503);
  }
  return rows;
}
function hasMiningHistory(rows) {
  // A SESSION_START audit entry is expected for an existing session and is not
  // evidence that rewards were credited. Recovery must be blocked only by a
  // claim or a prior recovery event; the exact zero-reward session checks below
  // remain the authority for this one-time repair.
  const creditedEvents = new Set(['SESSION_CLAIM', 'SESSION_RECOVERY']);
  return (Array.isArray(rows) ? rows : []).some(row =>
    creditedEvents.has(String(row && row.eventType || '').toUpperCase()));
}
function stableLedgerId(userId) {
  return crypto.createHash('sha256').update('fundb-ledger:' + userId).digest('hex').slice(0, 32);
}
function newRowId() { return crypto.randomBytes(18).toString('hex'); }
function deterministicSessionId(userId, timestamp) {
  return crypto.createHash('sha256')
    .update('fundb-session-start:' + userId + ':' + Math.floor(timestamp / DAY_MS))
    .digest('hex').slice(0, 32);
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
async function handleMiningAction({ action, userId, request, databaseId, headers, tableIds }) {
  const sessionsPath = rowPath(databaseId, tableIds.sessions);
  const ledgerPath = rowPath(databaseId, tableIds.ledger);
  const auditPath = rowPath(databaseId, tableIds.audit);
  const now = new Date();
  const nowIso = now.toISOString();

  const [userSessions, userLedgers] = await Promise.all([
    listUserRows(request, sessionsPath, headers, 'user_id', userId, [
      { method: 'equal', attribute: 'status', values: ['active'] }
    ]),
    listUserRows(request, ledgerPath, headers, 'userId', userId)
  ]);
  if (userLedgers.length > 1) fail('DUPLICATE_MINING_LEDGER', 'More than one mining ledger exists for this account. Mining is paused to protect the balance.', 409);
  let ledger = userLedgers[0] || null;

  // One-time migration of the two specifically verified legacy rows that were
  // originally written without the staging namespace. This runs only for the
  // authenticated staging identity, only on miningStatus, and only when the
  // staging scope is empty. It moves the newer session into staging and expires
  // the older row in the same transaction; it never creates a reward.
  const legacyRecoveryUserId = '6afccb6d00277313a897';
  const stagingRecoveryUserId = 'staging:' + legacyRecoveryUserId;
  const legacyRecoveryIds = {
    older: 'b695ecf8-ffd7-4bd8-b1ab-ba299d039199',
    newer: 'c8f1d360-fcd4-46e7-95f3-1673448acb70'
  };
  const legacyRecoveryTimes = {
    olderStart: '2026-12-11T03:41:54.042Z',
    olderEnd: '2026-12-12T03:41:54.042Z',
    newerStart: '2026-12-12T06:00:18.664Z',
    newerEnd: '2026-12-13T06:00:18.664Z'
  };
  if (action === 'miningStatus' && userId === stagingRecoveryUserId &&
      userSessions.length === 0 && !ledger && now.getTime() >= Date.parse(legacyRecoveryTimes.newerEnd)) {
    const [legacySessions, legacyLedgers, legacyAudit, stagingAudit] = await Promise.all([
      listUserRows(request, sessionsPath, headers, 'user_id', legacyRecoveryUserId, [
        { method: 'equal', attribute: 'status', values: ['active'] }
      ]),
      listUserRows(request, ledgerPath, headers, 'userId', legacyRecoveryUserId),
      listUserRows(request, auditPath, headers, 'userId', legacyRecoveryUserId),
      listUserRows(request, auditPath, headers, 'userId', stagingRecoveryUserId)
    ]);
    const older = legacySessions.find(row => row.$id === legacyRecoveryIds.older);
    const newer = legacySessions.find(row => row.$id === legacyRecoveryIds.newer);
    const exactLegacyRows = legacySessions.length === 2 &&
      legacySessions.every(row => String(row.status || '').toLowerCase() === 'active' &&
        String(row.user_id || '') === legacyRecoveryUserId && Number(row.reward_points) === 0) &&
      older && newer &&
      Date.parse(older.start_time || '') === Date.parse(legacyRecoveryTimes.olderStart) &&
      Date.parse(older.end_time || '') === Date.parse(legacyRecoveryTimes.olderEnd) &&
      Date.parse(newer.start_time || '') === Date.parse(legacyRecoveryTimes.newerStart) &&
      Date.parse(newer.end_time || '') === Date.parse(legacyRecoveryTimes.newerEnd);
    if (exactLegacyRows && legacyLedgers.length === 0 &&
        !hasMiningHistory(legacyAudit) && !hasMiningHistory(stagingAudit)) {
      const recoveredLedgerId = stableLedgerId(stagingRecoveryUserId);
      const recoveryAuditId = crypto.createHash('sha256')
        .update('fundb-session-recovery:' + legacyRecoveryIds.newer)
        .digest('hex').slice(0, 32);
      await transact(request, headers, [
        { action: 'update', databaseId, tableId: tableIds.sessions,
          rowId: legacyRecoveryIds.older,
          data: { status: 'expired', reward_points: 0 } },
        { action: 'update', databaseId, tableId: tableIds.sessions,
          rowId: legacyRecoveryIds.newer,
          data: { user_id: stagingRecoveryUserId } },
        { action: 'create', databaseId, tableId: tableIds.ledger,
          rowId: recoveredLedgerId,
          data: {
            userId: stagingRecoveryUserId,
            testnetBalance: 0,
            consecutiveDays: 0,
            totalQualifiedCycles: 0,
            adCompletionsToday: 0,
            sessionStartTime: newer.start_time,
            sessionEndTime: newer.end_time
          } },
        { action: 'create', databaseId, tableId: tableIds.audit,
          rowId: recoveryAuditId,
          data: { userId: stagingRecoveryUserId, eventType: 'SESSION_RECOVERY',
            amount: 0, timestamp: nowIso } }
      ]);
      older.status = 'expired';
      newer.user_id = stagingRecoveryUserId;
      userSessions.push(newer);
      ledger = {
        $id: recoveredLedgerId,
        userId: stagingRecoveryUserId,
        testnetBalance: 0,
        consecutiveDays: 0,
        totalQualifiedCycles: 0,
        adCompletionsToday: 0,
        sessionStartTime: newer.start_time,
        sessionEndTime: newer.end_time
      };
    }
  }

  // One-time, narrowly scoped repair for the verified staging account whose
  // two zero-reward sessions were diagnosed on 2026-12-13. This is deliberately
  // not a public action: it runs only during that account's normal status read,
  // and only if every immutable row ID, timestamp, owner, reward and empty-ledger
  // condition matches. Production user IDs and all other accounts are excluded.
  const recoveryTargetUserId = 'staging:6afccb6d00277313a897';
  const recoverySessionIds = {
    older: 'b695ecf8-ffd7-4bd8-b1ab-ba299d039199',
    newer: 'c8f1d360-fcd4-46e7-95f3-1673448acb70'
  };
  const recoveryTimes = {
    olderStart: '2026-12-11T03:41:54.042Z',
    olderEnd: '2026-12-12T03:41:54.042Z',
    newerStart: '2026-12-12T06:00:18.664Z',
    newerEnd: '2026-12-13T06:00:18.664Z'
  };
  if (action === 'miningStatus' && userId === recoveryTargetUserId && !ledger && userSessions.length === 2 &&
      userSessions.every(row => String(row.status || '').toLowerCase() === 'active' &&
        String(row.user_id || '') === recoveryTargetUserId && Number(row.reward_points) === 0) &&
      userSessions.some(row => row.$id === recoverySessionIds.older &&
        Date.parse(row.start_time || '') === Date.parse(recoveryTimes.olderStart) &&
        Date.parse(row.end_time || '') === Date.parse(recoveryTimes.olderEnd)) &&
      userSessions.some(row => row.$id === recoverySessionIds.newer &&
        Date.parse(row.start_time || '') === Date.parse(recoveryTimes.newerStart) &&
        Date.parse(row.end_time || '') === Date.parse(recoveryTimes.newerEnd)) &&
      now.getTime() >= Date.parse(recoveryTimes.newerEnd)) {
    const [recoveryAuditRows] = await Promise.all([
      listUserRows(request, auditPath, headers, 'userId', recoveryTargetUserId)
    ]);
    if (!hasMiningHistory(recoveryAuditRows)) {
      const older = userSessions.find(row => row.$id === recoverySessionIds.older);
      const newer = userSessions.find(row => row.$id === recoverySessionIds.newer);
      const recoveredLedgerId = stableLedgerId(recoveryTargetUserId);
      const recoveryAuditId = crypto.createHash('sha256')
        .update('fundb-session-recovery:' + recoverySessionIds.newer)
        .digest('hex').slice(0, 32);
      await transact(request, headers, [
        { action: 'update', databaseId, tableId: tableIds.sessions,
          rowId: recoverySessionIds.older,
          data: { status: 'expired', reward_points: 0 } },
        { action: 'create', databaseId, tableId: tableIds.ledger,
          rowId: recoveredLedgerId,
          data: {
            userId: recoveryTargetUserId,
            testnetBalance: 0,
            consecutiveDays: 0,
            totalQualifiedCycles: 0,
            adCompletionsToday: 0,
            sessionStartTime: newer.start_time,
            sessionEndTime: newer.end_time
          } },
        { action: 'create', databaseId, tableId: tableIds.audit,
          rowId: recoveryAuditId,
          data: { userId: recoveryTargetUserId, eventType: 'SESSION_RECOVERY',
            amount: 0, timestamp: nowIso } }
      ]);
      older.status = 'expired';
      ledger = {
        $id: recoveredLedgerId,
        userId: recoveryTargetUserId,
        testnetBalance: 0,
        consecutiveDays: 0,
        totalQualifiedCycles: 0,
        adCompletionsToday: 0,
        sessionStartTime: newer.start_time,
        sessionEndTime: newer.end_time
      };
    }
  }

  const activeSessions = userSessions.filter(row => String(row.status || '').toLowerCase() === 'active');
  let activeSession = activeSessions[0] || null;

  // The ledger is the authoritative pointer to the one session currently
  // associated with this account. Older/duplicate active rows must never be
  // allowed to block or replace that session, and must never be claimable.
  if (activeSessions.length > 1) {
    const ledgerStart = ledger && Date.parse(ledger.sessionStartTime || '');
    const ledgerEnd = ledger && Date.parse(ledger.sessionEndTime || '');
    const matchesLedger = Number.isFinite(ledgerStart) && Number.isFinite(ledgerEnd)
      ? activeSessions.filter(row =>
          Date.parse(row.start_time || '') === ledgerStart &&
          Date.parse(row.end_time || '') === ledgerEnd)
      : [];
    if (matchesLedger.length === 1) {
      activeSession = matchesLedger[0];
    } else {
      // Read only this authenticated storage identity's audit trail. The
      // composite userId/timestamp index supports this bounded query; there is
      // deliberately no table-wide scan and no mutation in this recovery path.
      const userAuditRows = await listUserRows(request, auditPath, headers, 'userId', userId);
      const relevantAuditEvents = userAuditRows
        .filter(row => ['SESSION_START', 'SESSION_CLAIM', 'SESSION_RECOVERY'].includes(String(row.eventType || '')))
        .sort((left, right) => Date.parse(right.timestamp || '') - Date.parse(left.timestamp || ''))
        .slice(0, 50)
        .map(row => ({
          eventType: String(row.eventType),
          timestamp: row.timestamp || null,
          amount: Number.isFinite(Number(row.amount)) ? Number(row.amount) : null
        }));
      // These details are returned only to the authenticated owner through the
      // existing function response. Full row IDs are needed for an auditable
      // Appwrite Console review; no credentials or other users' rows are exposed.
      const safeSessionSummary = row => ({
        id: String(row.$id || ''),
        ownerMatchesAuthenticatedUser: String(row.user_id || '') === userId,
        status: String(row.status || ''),
        startTime: row.start_time || null,
        endTime: row.end_time || null,
        rewardPoints: Number.isFinite(Number(row.reward_points)) ? Number(row.reward_points) : null,
        createdAt: row.$createdAt || null,
        updatedAt: row.$updatedAt || null
      });
      const diagnostics = {
        activeSessionCount: activeSessions.length,
        ledgerFound: Boolean(ledger),
        ledgerId: ledger && ledger.$id || null,
        ledgerBalance: ledger && ledger.testnetBalance !== undefined ? ledger.testnetBalance : null,
        consecutiveDays: ledger && ledger.consecutiveDays !== undefined ? ledger.consecutiveDays : null,
        ledgerSessionStartTime: ledger && ledger.sessionStartTime || null,
        ledgerSessionEndTime: ledger && ledger.sessionEndTime || null,
        lastClaimAt: ledger && ledger.lastClaimAt || null,
        activeSessions: activeSessions.map(safeSessionSummary),
        recentAuditEvents: relevantAuditEvents
      };
      fail('DUPLICATE_ACTIVE_SESSIONS',
        'Safe recovery check: ' + activeSessions.length + ' active mining sessions were found. Ledger start=' +
          (diagnostics.ledgerSessionStartTime || 'missing') + ', ledger end=' +
          (diagnostics.ledgerSessionEndTime || 'missing') + ', last claim=' +
          (diagnostics.lastClaimAt || 'missing') + '. Session references and timestamps are included in this response. No records were changed; mining remains paused to protect your balance.',
        409, diagnostics);
    }
  } else if (activeSessions.length === 1 && ledger &&
      ledger.sessionStartTime && ledger.sessionEndTime) {
    const ledgerStart = Date.parse(ledger.sessionStartTime);
    const ledgerEnd = Date.parse(ledger.sessionEndTime);
    const rowStart = Date.parse(activeSession.start_time || '');
    const rowEnd = Date.parse(activeSession.end_time || '');
    if (Number.isFinite(ledgerStart) && Number.isFinite(ledgerEnd) &&
        (rowStart !== ledgerStart || rowEnd !== ledgerEnd)) {
      // A previously claimed session can leave an old row marked active.
      // Only ignore it when the ledger proves that cycle was already claimed.
      const lastClaim = Date.parse(ledger.lastClaimAt || '');
      if (Number.isFinite(lastClaim) && lastClaim >= ledgerEnd) {
        activeSession = null;
      } else {
        fail('SESSION_LEDGER_MISMATCH',
          'The active mining session does not match the account ledger. Mining remains paused for a safe review.',
          409);
      }
    }
  }

  if (action === 'miningStatus') {
    const balance = ledger ? Number(ledger.testnetBalance || 0) : 0;
    if (!Number.isFinite(balance) || balance < 0) fail('INVALID_MINING_BALANCE', 'The saved mining balance is invalid; mining is paused.', 409);
    const endMs = activeSession ? new Date(activeSession.end_time).getTime() : 0;
    const startMs = activeSession ? new Date(activeSession.start_time).getTime() : 0;
    if (activeSession && (!Number.isFinite(endMs) || !Number.isFinite(startMs) || startMs > now.getTime())) {
      fail('INVALID_MINING_SESSION', 'The saved mining session has invalid timestamps; mining is paused.', 409);
    }
    const remainingMs = activeSession ? Math.max(0, endMs - now.getTime()) : 0;
    return {
      ok: true, serverTime: nowIso, balance: Number(balance.toFixed(2)),
      consecutiveDays: ledger ? Number(ledger.consecutiveDays || 0) : 0,
      session: activeSession ? {
        id: activeSession.$id, status: 'active',
        startTime: activeSession.start_time, endTime: activeSession.end_time,
        remainingMs, claimable: remainingMs === 0
      } : null,
      rewardsEnabled: true
    };
  }

  if (action === 'miningStart') {
    if (activeSession) {
      // A repeated start after a lost response is idempotent only when the
      // existing row ID, authenticated owner, exact 24-hour interval and
      // ledger pointer all prove it is the same server-created start.
      const existingStart = Date.parse(activeSession.start_time || '');
      const existingEnd = Date.parse(activeSession.end_time || '');
      if (String(activeSession.user_id || '') === userId &&
          Number.isFinite(existingStart) && Number.isFinite(existingEnd) &&
          deterministicSessionId(userId, existingStart) === activeSession.$id &&
          sessionMatchesLedger(activeSession, ledger) &&
          existingStart <= now.getTime() && existingEnd > now.getTime()) {
        return {
          ok: true, started: false, idempotent: true, serverTime: nowIso,
          balance: Number(ledger.testnetBalance || 0),
          session: { id: activeSession.$id, status: 'active',
            startTime: activeSession.start_time, endTime: activeSession.end_time,
            remainingMs: Math.max(0, existingEnd - now.getTime()), claimable: existingEnd <= now.getTime() }
        };
      }
      fail('SESSION_ALREADY_ACTIVE', 'A different or unverifiable 24-hour mining session is already active. No new session was created.', 409);
    }
    if (ledger && ledger.sessionEndTime) {
      const previousEnd = new Date(ledger.sessionEndTime).getTime();
      if (!Number.isFinite(previousEnd)) fail('INVALID_LEDGER_TIMESTAMP', 'The saved mining ledger timestamp is invalid; mining is paused.', 409);
      if (previousEnd > now.getTime()) fail('SESSION_ALREADY_ACTIVE', 'Your 24-hour mining session is already active.', 409);
    }
    const streakDecision = rules.getSessionStartDecision({
      consecutiveDays: ledger ? Number(ledger.consecutiveDays || 0) : 0,
      lastClaimAt: ledger ? ledger.lastClaimAt || null : null,
      now
    });
    if (!streakDecision.allowed) fail(streakDecision.reason || 'MINING_START_REJECTED', 'The saved mining streak has an invalid future timestamp. Mining is paused.', 409);
    // Same authenticated account + UTC day yields the same session row ID.
    // Simultaneous start requests therefore contend on one unique row instead
    // of creating parallel active sessions.
    const sessionId = deterministicSessionId(userId, now.getTime());
    const startTime = nowIso;
    const endTime = new Date(now.getTime() + DAY_MS).toISOString();
    const ledgerData = { sessionStartTime: startTime, sessionEndTime: endTime };
    const operations = [];
    if (ledger) {
      operations.push({ action: 'update', databaseId, tableId: tableIds.ledger, rowId: ledger.$id, data: ledgerData });
    } else {
      ledger = { $id: stableLedgerId(userId) };
      operations.push({ action: 'create', databaseId, tableId: tableIds.ledger, rowId: ledger.$id,
        data: { userId, testnetBalance: 0, consecutiveDays: 0, totalQualifiedCycles: 0, adCompletionsToday: 0, ...ledgerData } });
    }
    operations.push({ action: 'create', databaseId, tableId: tableIds.sessions, rowId: sessionId,
      data: { user_id: userId, start_time: startTime, end_time: endTime, status: 'active', reward_points: 0, duration_hours: 24 } });
    operations.push({ action: 'create', databaseId, tableId: tableIds.audit, rowId: newRowId(),
      data: { userId, eventType: 'SESSION_START', amount: 0, timestamp: nowIso } });
    try {
      await transact(request, headers, operations);
    } catch (writeError) {
      // A timeout or concurrent same-day request may hide a successful commit.
      // Read back the exact deterministic row and ledger pointer before deciding
      // whether this request can safely return the already-created session.
      try {
        const [savedSessions, savedLedgers] = await Promise.all([
          listUserRows(request, sessionsPath, headers, 'user_id', userId, [
            { method: 'equal', attribute: 'status', values: ['active'] }
          ]),
          listUserRows(request, ledgerPath, headers, 'userId', userId)
        ]);
        const savedLedger = savedLedgers.length === 1 ? savedLedgers[0] : null;
        const savedSession = savedSessions.length === 1 ? savedSessions[0] : null;
        if (savedSession && savedSession.$id === sessionId &&
            String(savedSession.user_id || '') === userId &&
            savedSession.start_time === startTime && savedSession.end_time === endTime &&
            sessionMatchesLedger(savedSession, savedLedger)) {
          return { ok: true, started: false, idempotent: true, serverTime: new Date().toISOString(),
            balance: Number(savedLedger.testnetBalance || 0),
            session: { id: sessionId, status: 'active', startTime, endTime,
              remainingMs: Math.max(0, Date.parse(endTime) - Date.now()), claimable: Date.now() >= Date.parse(endTime) } };
        }
      } catch (_) {
        // Preserve the original transaction error. A failed readback must not
        // be interpreted as proof that the write succeeded.
      }
      throw writeError;
    }
    return { ok: true, started: true, serverTime: nowIso, balance: Number(ledger.testnetBalance || 0),
      session: { id: sessionId, status: 'active', startTime, endTime, remainingMs: DAY_MS, claimable: false } };
  }

  if (action === 'miningClaim') {
    if (!activeSession) fail('NO_CLAIMABLE_SESSION', 'There is no active mining session to claim.', 409);
    const decision = rules.completeMainMiningCycle({
      consecutiveDays: ledger ? Number(ledger.consecutiveDays || 0) : 0,
      lastClaimAt: ledger ? ledger.lastClaimAt || null : null,
      sessionStartTime: activeSession.start_time,
      now
    });
    if (!decision.accepted) {
      const messages = { SESSION_NOT_EXPIRED: 'Your 24-hour mining session has not finished yet.',
        SESSION_START_IN_FUTURE: 'This session has a future start time and cannot be claimed.',
        LAST_CLAIM_IN_FUTURE: 'The saved previous claim time is invalid; mining is paused.',
        SESSION_STARTED_BEFORE_PREVIOUS_CLAIM: 'This session overlaps a previous claim and cannot be claimed.' };
      fail(decision.code, messages[decision.code] || 'This mining session cannot be claimed.', 409);
    }
    if (!ledger) fail('MINING_LEDGER_MISSING', 'The mining ledger is missing; no reward was issued.', 409);
    const oldBalance = Number(ledger.testnetBalance || 0);
    if (!Number.isFinite(oldBalance) || oldBalance < 0) fail('INVALID_MINING_BALANCE', 'The saved mining balance is invalid; no reward was issued.', 409);
    const nextBalance = Number((oldBalance + SESSION_REWARD).toFixed(2));
    const operations = [
      { action: 'update', databaseId, tableId: tableIds.sessions, rowId: activeSession.$id,
        data: { status: 'completed', reward_points: SESSION_REWARD } },
      { action: 'update', databaseId, tableId: tableIds.ledger, rowId: ledger.$id,
        data: { testnetBalance: nextBalance, consecutiveDays: decision.consecutiveDays,
          totalQualifiedCycles: Number(ledger.totalQualifiedCycles || 0) + 1, lastClaimAt: nowIso } },
      // Deterministic per-session audit row ID is the durable idempotency
      // barrier: concurrent/retried claims must contend on the same unique row.
      { action: 'create', databaseId, tableId: tableIds.audit,
        rowId: crypto.createHash('sha256').update('fundb-session-claim:' + activeSession.$id).digest('hex').slice(0, 32),
        data: { userId, eventType: 'SESSION_CLAIM', amount: SESSION_REWARD, timestamp: nowIso } }
    ];
    await transact(request, headers, operations);
    return { ok: true, claimed: true, amount: SESSION_REWARD, asset: 'tFUNDB',
      balance: nextBalance, consecutiveDays: decision.consecutiveDays,
      withdrawalStreakComplete: decision.withdrawalStreakComplete, serverTime: nowIso, session: null };
  }
  fail('UNSUPPORTED_ACTION', 'This FundB mining action is not available.');
}
module.exports = { handleMiningAction };
