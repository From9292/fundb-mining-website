# FundB Mining Engine — secure backend implementation gates

Status: staging implementation groundwork only. This document and the pure verifier module do not enable mining, award FUNDB, change balances, or create database tables.

## Existing Appwrite configuration already recorded for FundB

- Project: `fundB` (`6aedc1580001af2161b0`)
- Database: `fundB_database`
- Existing tables: `mining_sessions`, `daily_rewards`, `profile`, `referral_rewards`, `fundb_device_registry`, and the separately named FundB Transactions table.
- The configured mining table identifier has previously been recorded as `mining_sessions`; the daily reward table identifier as `daily_rewards`.
- The known `mining_sessions` attributes are `user_id` (string, 50), `start_time` (datetime), `end_time` (datetime), `status` (string, 20), `reward_points` (integer), and `duration_hours` (integer, 1–24). Existing index: `user_status_idx` on `user_id` ASC + `status` ASC.
- The known `daily_rewards` attributes are `user_id` (string, 50), `reward_points` (integer constrained to 0–0), and `claim_date` (datetime); no index was recorded.
- The existing Profile data uses `userId`, `points`, `referred_by`, and `total_referrals`. The legacy `points` value is not a FUNDB token balance and must not be relabelled or converted.
- The existing FundB Transactions endpoint is read-only. Do not repurpose it as a writable balance ledger.

These recorded schemas are sufficient to identify the current legacy tables, but not to safely credit a 3.00 tFUNDB reward. In particular, `daily_rewards.reward_points` is constrained to zero, and no verified append-only tFUNDB ledger schema or atomic transaction design has been confirmed. Do not write mining rewards into these legacy tables.

## Product policy already requested

- One full 24-hour session is planned to yield exactly 3.00 tFUNDB.
- A session may start only after 10 distinct provider-verified rewarded-ad completions.
- The user must start the next session within the 24-hour continuation window to preserve the streak.
- Withdrawal policy previously specified seven consecutive mining cycles and a 21.00 tFUNDB minimum. Wallet transfers and withdrawals remain disabled pending mainnet readiness.
- The FUNDB dashboard must continue to show `FUNDB $0.00` and the BNB Smart Chain testnet / no market price or cash value disclosure until a real token-balance integration exists.

These are the owner's requested product rules, not proof that the service is active or that tFUNDB has cash value.

## AdMob verification groundwork

`admob-ssv.js` is a pure verifier for signed AdMob server-side verification (SSV) callbacks. It verifies the signature using a caller-supplied trusted Google public key, checks callback age, and can restrict the ad-unit ID and reward metadata. It does not create Appwrite rows or credit rewards.

The current AdMob app/rewarded unit configuration alone does not prove SSV is enabled or that callbacks reach FundB. Before activation, configure the AdMob SSV callback URL and opaque custom data, obtain and refresh Google's official public keys securely, validate the app/ad-unit identifiers, and persist each `transaction_id` under a unique index before counting it. Never accept a client-side ad completion, count, user ID, or reward value as authoritative.

## Required next implementation gates

1. Keep the verifier isolated from the current user-JWT API until a separate, correctly secured server-to-server callback route is configured. Do not weaken the existing Appwrite function's authenticated execution access to make callbacks work.
2. Confirm live TablesDB table IDs, all column types, required fields, unique indexes and transaction/atomicity support using read-only access. The recorded IDs above must not be treated as a substitute for live schema verification.
3. Add dedicated, additive-only ad-event and immutable tFUNDB reward-ledger storage with unique provider-event and claim idempotency keys. Do not alter or repurpose Profile, `daily_rewards`, or FundB Transactions.
4. Implement authenticated status/start/claim/history actions. The server derives user identity from the verified Appwrite JWT, server time from the function runtime, and the 3.00 reward from a versioned server policy. Reject client-supplied user IDs, counts, timestamps, rates, balances and amounts.
5. Enforce one active session per user, 10 unique verified events, a 24-hour minimum session duration, one claim per session, replay protection, and concurrency-safe writes. If atomicity or unique indexes cannot be guaranteed, fail closed and do not credit.
6. Test invalid signatures, stale callbacks, wrong ad units, duplicate events, user mismatch, fewer than 10 ads, concurrent start/claim, altered client clocks, idempotent retries, cross-user isolation, and preservation of existing profile/referral data.
7. Only after staging SSV callbacks and ledger writes are verified end-to-end may the mining UI be considered for activation.

## Non-negotiable safety boundaries

- No changes to production branch, existing Appwrite user/profile/referral rows, or wallet functions in this milestone.
- No public table permissions.
- No browser-side or client-side FUNDB crediting.
- No activation based on ordinary display ads or client-reported rewarded-ad completion.
- No conversion of legacy Profile points into FUNDB.
- Keep the mining dashboard locked and FUNDB balance at 0.00 until all backend and live integration gates pass.
