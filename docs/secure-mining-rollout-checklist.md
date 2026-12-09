# FundB Secure Mining — Staging Rollout Gates

Status: implementation checklist; no rewards, payouts, or live Appwrite resources are activated by this document.

## Safety boundary

- Work only on `fundb-secure-mining-staging` until the user reviews the preview and all acceptance tests pass.
- Do not edit `fundb-production-hardening`, the existing Profile table, existing referral records, or existing mission records as part of this feature.
- Do not create a second Appwrite project or replace the existing database.
- Keep reward and withdrawal controls disabled until the backend, provider callback, and testnet payout gates below pass.
- Never put Appwrite API keys, AdMob secrets, treasury private keys, JWTs, or seed phrases in Git, browser code, logs, screenshots, or chat.

## Confirmed existing Appwrite identifiers

- Project ID: `6aedc1580001af2161b0`.
- Database ID: `fundB_database`.
- Existing Profile table ID: `6aedcd650007f44a070f`.
- Existing mining sessions table ID: `mining_sessions`.
- These existing resources are preserved. New mining ledger, audit, and withdrawal tables are additive only; their IDs must be recorded after they are created in Appwrite. The project ID is not the database ID.

## Existing backend compatibility

The existing FundB Rewards API authenticates the Appwrite user from the request JWT and supports profile, transaction-history, mission, and device-registration actions. New actions must be added to its explicit action allowlist without changing the behavior or authorization of those existing actions. Unknown actions must continue to fail closed.

## Additive data model

Create these new TablesDB tables only after the existing database and table IDs are confirmed in the Appwrite console:

### users_ledger
- `userId`: required string; unique index.
- `testnetBalance`: numeric, default 0.
- `sessionStartTime`, `sessionEndTime`: nullable datetime.
- `adCompletionsToday`: integer, default 0.
- `consecutiveDays`: integer, default 0; authoritative consecutive main-mining streak, reset after a missed next-session start window or a successful weekly withdrawal.
- `totalQualifiedCycles`: integer, default 0; lifetime analytics only, never grants withdrawal eligibility.
- `lastClaimAt`: nullable datetime; server timestamp of the last successful main-mining claim.
- `lastWeeklyWithdrawalAt`: nullable datetime; server timestamp of the last successful weekly withdrawal.
- `externalBscAddress`: nullable string.

### mining_audit_log
- `logId`: stable unique row ID.
- `userId`, `eventType`, `amount`, `txHash`, `timestamp`.
- Append-only: client users receive no direct create, update, or delete permissions. Only the trusted server function writes audit events.

### withdrawal_requests
- `requestId`: stable unique row ID.
- `userId`, `destinationAddress`, `amount`, `status`, `bscTestnetTxHash`, `createdAt`.
- Status transitions are server-controlled; clients cannot set SENT or supply a transaction hash.

The withdrawal rule is confirmed: seven uninterrupted main-mining days are required; a missed required day resets the consecutive streak. Store `totalQualifiedCycles` for analytics only; it never grants withdrawal eligibility.

## Withdrawal eligibility — confirmed product rule

The owner has confirmed that withdrawal qualification requires an uninterrupted seven-day main-mining streak. This is not a cumulative seven-session counter.

- A qualifying day is earned only when the user's main FUNDB mining 24-hour session is completed and successfully claimed by the server.
- The user must complete seven qualifying main-mining days consecutively. A missed required mining day or an incomplete/expired cycle breaks the streak; the server resets consecutiveDays to 0. The user must then build a new seven-day streak from the beginning.
- Other missions, referrals, community activities, and other in-app tasks may add earnings to the user's balance, including earnings above 21 FUNDB, but they never count as a main-mining day and cannot substitute for the seven-day streak.
- A user who earns at least 21 FUNDB from other tasks but does not complete the uninterrupted seven-day main-mining streak is not eligible for that week's withdrawal.
- Once seven consecutive main-mining days are completed, the user may request one withdrawal in that weekly eligibility period only if the server-confirmed available balance is at least 21 FUNDB.
- After a successful weekly withdrawal, the same seven-day streak cannot be reused for another withdrawal. A new seven-day qualifying streak is required for the next weekly withdrawal. The balance check and weekly-eligibility consumption must be atomic and idempotent.
- The server must enforce the 24-hour session duration and next-session start window using server UTC time. Browser time, local timezone changes, repeated requests, or client-side edits must not preserve or restore a streak.
- totalQualifiedCycles may remain as lifetime analytics only. It must never grant withdrawal eligibility.

## Server-side invariants

1. Derive user identity only from Appwrite's verified JWT; ignore user IDs supplied in request bodies.
2. Never accept balance, reward amount, ad count, timestamps, withdrawal status, or transaction hash from the browser as authoritative.
3. Use server UTC time for session start/end and expiry.
4. Require ten distinct, cryptographically verified ad callback transactions before a session can start.
5. Verify the provider's signed callback before recording an ad; enforce a unique provider transaction ID so retries cannot increment the ad count twice.
6. Enforce one active 24-hour session per user.
7. A claim is accepted only after server time reaches the saved session end time.
8. Make claims idempotent and concurrency-safe. A repeated request must never credit twice.
9. Commit the balance update, cycle counters, session reset, and audit event atomically using a TablesDB transaction.
10. For withdrawals, require consecutiveDays >= 7 and available balance >= 21 FUNDB; other task earnings count toward the balance but never toward the mining streak. Reserve/debit funds, consume the weekly eligibility, and create the request atomically; reconcile a broadcast failure without marking the request SENT.
11. Treasury signing credentials belong only in protected Appwrite Function environment variables. Never expose them to the PWA or GitHub.
12. Do not return a successful payout result until the signed transaction is broadcast and a transaction hash is available.

## Rewarded-ad integration gate

- AdMob rewarded ads are a native Android integration. A web page must not pretend that an Android AdMob SDK callback is available in the browser.
- Use Google's supported server-side verification callback for the native rewarded ad.
- Verify callback signature and expected application/ad-unit configuration; bind the signed custom data to the authenticated FundB user.
- Persist each provider transaction ID once, then increment that user's daily count.
- Keep the website's ad button disabled or clearly marked unavailable until the callback has been observed and verified in a real test.

## Wallet and withdrawal gate

- Validate BNB Smart Chain testnet addresses with a maintained EVM library.
- Confirm chain ID 97 at the payout signer/RPC boundary.
- Do not display a contract address unless it is found in deployment records and independently checked on BscScan Testnet.
- Keep internal Send and Receive disabled until the native wallet/security architecture is independently reviewed.
- Show a testnet transaction link only after a real transaction hash is returned.

## Required automated and staging tests

- Existing profile sync, referral attribution, mission submission, mission review, device registration, and transaction history regression tests pass.
- Unauthenticated and cross-user requests are rejected.
- Ad callback invalid signature, wrong app/ad unit, expired callback, and duplicate transaction ID are rejected.
- Ad count cannot exceed the configured daily limit through replay or concurrent callbacks.
- Session start before 10/10 is rejected; duplicate start is rejected.
- Claim before expiry is rejected; duplicate and concurrent claims credit exactly once.
- Server restarts and browser clock changes do not change eligibility.
- Audit rows cannot be updated/deleted by users.
- A completed seven-day streak with balance below 21 FUNDB is not withdrawable; additional task earnings may raise the balance to the threshold without changing the streak.
- Seven total cycles with any missed day do not qualify; the missed day resets the consecutive streak.
- Task/referral earnings without seven consecutive main-mining days do not qualify.
- A seven-day streak can be consumed for only one weekly withdrawal; duplicate/concurrent requests cannot reuse it.
- Withdrawal below the threshold, wrong chain, malformed address, insufficient balance, duplicate request, RPC failure, and broadcast timeout are handled safely.
- A successful testnet withdrawal has a verifiable chain transaction and matching audit/request records.
- Mobile layout, dashboard navigation, sign-in, referrals, and missions are regression-tested.

## Release sequence

1. Confirm Appwrite database ID, existing function deployment ID, exact table IDs, and function API scopes using the authenticated Appwrite console.
2. Add new tables and indexes without touching existing tables.
3. Implement and test the server handlers on staging.
4. Integrate and prove real signed rewarded-ad callbacks.
5. Test a controlled BNB testnet payout with a funded test treasury.
6. Deploy the staging web preview and run the complete regression checklist.
7. Review the diff and preview with the project owner.
8. Only then prepare a separate production pull request. Never auto-merge or deploy to production.

## Explicit current state

This checklist does not create Appwrite tables, deploy functions, verify AdMob callbacks, mint tokens, or send transactions. Those actions require authenticated Appwrite access and successful end-to-end tests.
