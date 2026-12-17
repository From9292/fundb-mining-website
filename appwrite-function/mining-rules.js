// Pure server-side rules for FundB's main mining streak and weekly withdrawal gate.
// This module has no Appwrite, browser, wallet, or network dependencies.
// Call these functions only after authenticating the user and reading their ledger row.

const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;
const NEXT_SESSION_START_WINDOW_MS = 24 * 60 * 60 * 1000;
const REQUIRED_CONSECUTIVE_DAYS = 7;
const MIN_WITHDRAWAL_FUNDB = 21;
const MAX_WITHDRAWAL_FUNDB = 105;

function validDate(value, fieldName) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    const error = new TypeError(fieldName + ' must be a valid date.');
    error.code = 'INVALID_MINING_TIMESTAMP';
    throw error;
  }
  return date;
}

function getSessionStartDecision({ consecutiveDays = 0, lastClaimAt = null, now }) {
  const currentTime = validDate(now, 'now');
  const streak = Number.isInteger(consecutiveDays) && consecutiveDays > 0 ? consecutiveDays : 0;

  if (!lastClaimAt || streak === 0) {
    return { allowed: true, consecutiveDays: 0, streakReset: streak > 0, reason: 'FIRST_OR_NEW_STREAK' };
  }

  const lastClaim = validDate(lastClaimAt, 'lastClaimAt');
  if (lastClaim.getTime() > currentTime.getTime()) {
    return { allowed: false, consecutiveDays: 0, streakReset: true, reason: 'LAST_CLAIM_IN_FUTURE' };
  }
  const deadline = new Date(lastClaim.getTime() + NEXT_SESSION_START_WINDOW_MS);
  if (currentTime.getTime() > deadline.getTime()) {
    return { allowed: true, consecutiveDays: 0, streakReset: true, reason: 'MISSED_NEXT_SESSION_WINDOW' };
  }

  return { allowed: true, consecutiveDays: streak, streakReset: false, reason: 'STREAK_CONTINUES' };
}

function completeMainMiningCycle({ consecutiveDays = 0, lastClaimAt = null, sessionStartTime, sessionEndTime = null, now }) {
  const currentTime = validDate(now, 'now');
  const sessionStart = validDate(sessionStartTime, 'sessionStartTime');
  // Older pure-rule callers may omit the end time; the authenticated mining API
  // always supplies the stored end_time and must prove an exact 24-hour interval.
  const sessionEnd = sessionEndTime === null
    ? new Date(sessionStart.getTime() + SESSION_DURATION_MS)
    : validDate(sessionEndTime, 'sessionEndTime');
  const streak = Number.isInteger(consecutiveDays) && consecutiveDays > 0 ? consecutiveDays : 0;

  if (sessionStart.getTime() > currentTime.getTime()) {
    return { accepted: false, code: 'SESSION_START_IN_FUTURE' };
  }
  if (sessionEnd.getTime() - sessionStart.getTime() !== SESSION_DURATION_MS) {
    return { accepted: false, code: 'SESSION_DURATION_INVALID' };
  }
  if (currentTime.getTime() < sessionEnd.getTime()) {
    return { accepted: false, code: 'SESSION_NOT_EXPIRED' };
  }

  let previousStreak = streak;
  if (lastClaimAt) {
    const lastClaim = validDate(lastClaimAt, 'lastClaimAt');
    if (lastClaim.getTime() > currentTime.getTime()) {
      return { accepted: false, code: 'LAST_CLAIM_IN_FUTURE' };
    }
    if (sessionStart.getTime() < lastClaim.getTime()) {
      return { accepted: false, code: 'SESSION_STARTED_BEFORE_PREVIOUS_CLAIM' };
    }
    const startDeadline = lastClaim.getTime() + NEXT_SESSION_START_WINDOW_MS;
    if (sessionStart.getTime() > startDeadline) previousStreak = 0;
  } else {
    previousStreak = 0;
  }

  const nextConsecutiveDays = previousStreak + 1;
  return {
    accepted: true,
    consecutiveDays: nextConsecutiveDays,
    streakReset: previousStreak === 0 && streak > 0,
    withdrawalStreakComplete: nextConsecutiveDays >= REQUIRED_CONSECUTIVE_DAYS
  };
}

function getWithdrawalEligibility({ consecutiveDays = 0, availableBalance = 0, lastWeeklyWithdrawalAt = null, now = new Date() }) {
  const days = Number.isInteger(consecutiveDays) ? consecutiveDays : 0;
  const balance = Number(availableBalance);
  const validBalance = Number.isFinite(balance) && balance >= 0;
  const currentTime = validDate(now, 'now');
  let weeklyWindowPassed = true;
  if (lastWeeklyWithdrawalAt) {
    const lastWithdrawal = validDate(lastWeeklyWithdrawalAt, 'lastWeeklyWithdrawalAt');
    weeklyWindowPassed = lastWithdrawal.getTime() <= currentTime.getTime() &&
      currentTime.getTime() - lastWithdrawal.getTime() >= 7 * 24 * 60 * 60 * 1000;
  }

  return {
    eligible: days >= REQUIRED_CONSECUTIVE_DAYS && validBalance && balance >= MIN_WITHDRAWAL_FUNDB && weeklyWindowPassed,
    streakComplete: days >= REQUIRED_CONSECUTIVE_DAYS,
    balanceSufficient: validBalance && balance >= MIN_WITHDRAWAL_FUNDB,
    weeklyWindowPassed,
    requiredConsecutiveDays: REQUIRED_CONSECUTIVE_DAYS,
    minimumBalance: MIN_WITHDRAWAL_FUNDB,
    maximumWithdrawal: MAX_WITHDRAWAL_FUNDB
  };
}

function consumeWeeklyWithdrawal({ consecutiveDays = 0, availableBalance = 0, requestedAmount, lastWeeklyWithdrawalAt = null, now = new Date() }) {
  const amount = Number(requestedAmount);
  const balance = Number(availableBalance);
  const eligibility = getWithdrawalEligibility({ consecutiveDays, availableBalance: balance, lastWeeklyWithdrawalAt, now });

  if (!eligibility.eligible) {
    return { accepted: false, code: 'WITHDRAWAL_NOT_ELIGIBLE', eligibility };
  }
  if (!Number.isFinite(amount) || amount < MIN_WITHDRAWAL_FUNDB) {
    return { accepted: false, code: 'WITHDRAWAL_BELOW_MINIMUM', eligibility };
  }
  if (amount > MAX_WITHDRAWAL_FUNDB) {
    return { accepted: false, code: 'WITHDRAWAL_ABOVE_WEEKLY_MAXIMUM', eligibility };
  }
  if (amount > balance) {
    return { accepted: false, code: 'INSUFFICIENT_AVAILABLE_BALANCE', eligibility };
  }

  // The caller must persist this reset, balance reservation, withdrawal request,
  // and audit event in one atomic server-side transaction.
  return {
    accepted: true,
    nextConsecutiveDays: 0,
    nextAvailableBalance: balance - amount,
    requiresNewSevenDayStreak: true
  };
}

module.exports = {
  SESSION_DURATION_MS,
  NEXT_SESSION_START_WINDOW_MS,
  REQUIRED_CONSECUTIVE_DAYS,
  MIN_WITHDRAWAL_FUNDB,
  MAX_WITHDRAWAL_FUNDB,
  getSessionStartDecision,
  completeMainMiningCycle,
  getWithdrawalEligibility,
  consumeWeeklyWithdrawal
};
