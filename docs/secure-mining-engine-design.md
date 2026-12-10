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

## Product policy and current staging state

- The earlier product specification requested 10 rewarded-ad completions before a 24-hour mining session and a planned 3.00 tFUNDB cycle. That ad prerequisite is **suspended for AdMob** pending a written policy review; it must not be implemented as an AdMob-to-crypto incentive.
- The dashboard's `AD PROGRESS 0 / 10` display is intentionally preserved as a visible, inactive preview indicator. In the current staging `index.html`, it is hard-coded to `0/10`; it is not connected to an ad provider, verified events, mining eligibility, or a reward ledger. Do not remove or redesign this UI indicator as part of backend safety work without an explicit product decision.
- The mining button is currently disabled and labelled preview-only. The 24-hour participation check-in is not token mining and does not create FUNDB rewards. No live mining session or reward claim is enabled by this preview.
- A full 24-hour session was previously planned to yield exactly 3.00 tFUNDB. This remains a product proposal only; it cannot be credited until a separate secure server-side ledger and policy approval are completed.
- The user must start the next session within the 24-hour continuation window to preserve the streak, if/when real mining is safely activated.
- Withdrawal policy previously specified seven consecutive mining cycles and a 21.00 tFUNDB minimum. Wallet transfers and withdrawals remain disabled pending mainnet readiness.
- The FUNDB dashboard must continue to show `FUNDB $0.00` and the BNB Smart Chain testnet / no market price or cash value disclosure until a real token-balance integration exists.

These are the owner's requested product rules and the current preview's actual state, not proof that mining is active or that tFUNDB has cash value.

## AdMob policy gate — BLOCKED for mining rewards

Google's AdMob compensation policy restricts ads in apps that promise payment or incentives for users who view or click ads. Google's rewarded-ad policy separately treats cryptocurrency as a direct monetary item and does not permit it as a rewarded-ad reward. The earlier FundB proposal to require 10 rewarded ads before mining, where a mining cycle was planned to credit 3.00 tFUNDB, creates a direct policy risk and must not be connected to AdMob unless Google provides written confirmation that the exact design is permitted.

Therefore:
- Preserve the existing dashboard's `AD PROGRESS 0 / 10` preview section for now, but keep it clearly inactive. It is currently a static display, not a working ad counter.
- Do not make AdMob views/clicks a mining-start condition or a source of FUNDB/tFUNDB rewards.
- Do not configure the AdMob SSV callback to credit tFUNDB, FUNDB, mining sessions, referrals, or withdrawal eligibility.
- Do not swap cryptocurrency rewards for a different label while preserving their redeemable/transferable value.
- Keep the Android rewarded-ad sample limited to Google's official test ad unit and debug builds; never replace it with a live ad unit as a workaround.
- The AdMob application ID in the Android manifest is publisher configuration only; it is not evidence that live ad serving is enabled.
- Keep live AdMob serving disabled until the actual FundB model has been reviewed against Google's current policies and eligibility is confirmed in writing. If Google does not approve the model, use a different business-revenue approach that does not compensate ad views/clicks.
- Mining, if later approved and activated, must be independent of ad views and must use its own authenticated server-side eligibility and reward ledger.

This is a safety hold on the AdMob integration, not an instruction to delete the dashboard's 10-ad preview section or to remove the planned mining feature. It supersedes the earlier engineering proposal to use AdMob completions as the mining activation threshold.

## AdMob verification groundwork

`admob-ssv.js` is a pure verifier for signed AdMob server-side verification (SSV) callbacks. It verifies the signature using a caller-supplied trusted Google public key, checks callback age, and can restrict the ad-unit ID and reward metadata. It does not create Appwrite rows or credit rewards.

The current AdMob app/rewarded unit configuration alone does not prove SSV is enabled or that callbacks reach FundB. Before activation, configure the AdMob SSV callback URL and opaque custom data, obtain and refresh Google's official public keys securely, validate the app/ad-unit identifiers, and persist each `transaction_id` under a unique index before counting it. Never accept a client-side ad completion, count, user ID, or reward value as authoritative.

## Required next implementation gates

1. Keep the verifier isolated from the current user-JWT API until a separate, correctly secured server-to-server callback route is configured. Do not weaken the existing Appwrite function's authenticated execution access to make callbacks work.
2. Confirm live TablesDB table IDs, all column types, required fields, unique indexes and transaction/atomicity support using read-only access. The recorded IDs above must not be treated as a substitute for live schema verification.
3. Add dedicated, additive-only ad-event and immutable tFUNDB reward-ledger storage with unique provider-event and claim idempotency keys. Do not alter or repurpose Profile, `daily_rewards`, or FundB Transactions.
4. Implement authenticated status/start/claim/history actions. The server derives user identity from the verified Appwrite JWT, server time from the function runtime, and the 3.00 reward from a versioned server policy. Reject client-supplied user IDs, counts, timestamps, rates, balances and amounts.
5. If mining is approved for activation, enforce one active session per user, a 24-hour minimum session duration, one claim per session, replay protection, and concurrency-safe writes. Do not include AdMob event counts as mining eligibility. If atomicity or unique indexes cannot be guaranteed, fail closed and do not credit.
6. Test invalid signatures, stale callbacks, wrong ad units, duplicate events, user mismatch, concurrent start/claim, altered client clocks, idempotent retries, cross-user isolation, and preservation of existing profile/referral data. Also test that the dashboard's inactive 0/10 indicator remains present while it has no authority over mining.
7. Only after staging SSV callbacks and ledger writes are verified end-to-end may the mining UI be considered for activation.

## Non-negotiable safety boundaries

- No changes to production branch, existing Appwrite user/profile/referral rows, or wallet functions in this milestone.
- No public table permissions.
- No browser-side or client-side FUNDB crediting.
- No activation based on ordinary display ads or client-reported rewarded-ad completion.
- No conversion of legacy Profile points into FUNDB.
- Keep the mining dashboard locked and FUNDB balance at 0.00 until all backend and live integration gates pass.

## Isolated mining policy helper — staging only

`appwrite-function/mining-policy.js` contains pure decision helpers for the proposed mining policy:
- A 24-hour session window based on a supplied server timestamp.
- No ad count, ad event, or AdMob callback is accepted as a mining-start input.
- A claim is evaluated only for the authenticated user's own active session after the full 24 hours.
- The proposed claim amount is fixed at 3.00 tFUNDB in a versioned policy helper; the client cannot supply the amount.
- A deterministic SHA-256 idempotency key is derived from policy version, authenticated user ID, and session ID.
- Already-claimed sessions, future start times, invalid identifiers, and cross-user claims are rejected.

The helper is deliberately not imported by `index.js`, is not exposed through an API action, and performs no Appwrite writes. Its tests prove the policy decisions only; they do not prove persistent idempotency, atomic balance updates, or live mining. The dashboard remains locked.

## Current activation blocker

Before wiring any start/claim API, a read-only inspection of the live Appwrite database must confirm exact table IDs, columns, required attributes, unique indexes, permissions, and supported atomic transaction behavior. The currently recorded legacy schema is insufficient: `daily_rewards.reward_points` is constrained to zero, and no append-only tFUNDB ledger has been verified. Do not guess table IDs, create/modify tables, alter permissions, or write reward data until this inspection is complete and the owner approves the additive schema plan.


## Owner-confirmed referral_rewards schema — 2026-12-10

The owner supplied the current Appwrite TablesDB Columns and Indexes view for the existing `referral_rewards` table. The visible schema is:

- `referrer_id`: string, maximum length 50.
- `referred_user_id`: string, maximum length 50.
- `reward_points`: integer constrained to 0–0.
- `created_at`: datetime.
- System columns: `$id` (string), `$createdAt` (datetime), and `$updatedAt` (datetime).
- Available unique index: `unique_referred_user` on `referred_user_id` ascending.

This confirms that a referred user can have at most one row under that unique index. It does not confirm referral reward crediting: `reward_points` can only be zero. Preserve this table and index; do not repurpose it as a tFUNDB ledger or change its constraints as part of mining implementation. This owner-provided view confirms the displayed columns and index only; it does not independently verify table permissions, row data, or atomic transaction behavior.


## Ad-free check-in and separated monetization roadmap — 2026-12-10

The owner approved the following staging product direction. The existing dashboard 10-ad area must remain visible; it is not to be deleted. Its label is now `ADMOB PREVIEW`, with a static `0 / 10` and explicit text that it is inactive and not required for check-in. It is not connected to an ad provider, mining eligibility, or rewards.

The planned 24-hour check-in is ad-free. The current button remains disabled because the server-side session and reward ledger are not yet activated; the UI must not imply that a client-side timer is a real mining session or that a claim has been recorded. The ad-preview count must never control the check-in button.

Future monetization work is deliberately separate and gated:
- Do not place live AdMob units or rewarded-ad controls in this staging milestone.
- Evaluate native Android banner/interstitial placements only after Play distribution, app readiness review, and policy checks. Keep Wallet screens free of ads and avoid placements adjacent to navigation or action controls.
- Evaluate optional rewarded ads for strictly in-app, non-transferable game/learning perks only after reviewing both the rewarded-ad rules and the broader compensation-program policy for the whole FundB app. Each rewarded ad must be individually opted into. Do not promise approval or add a reward flow before policy clearance.
- Do not connect ad views, clicks, impressions, or callbacks to FUNDB, tFUNDB, mining eligibility, referrals, withdrawals, or token balances.
- The current web page loads the AdSense publisher script but contains no verified ad-unit placement in this source. Do not assume that this script alone means AdSense is approved or generating revenue; any web placements require separate AdSense site approval and policy review.
- Before AdMob can complete app readiness review, the Android app must be publicly available in a supported app store, linked in AdMob, and satisfy app-ads.txt verification requirements where applicable. Play Store approval and AdMob readiness are separate reviews.

The Android WebView currently loads the production Pages host. Do not change that host as part of this UI copy update; staging APK targeting requires a separately tested build change.
