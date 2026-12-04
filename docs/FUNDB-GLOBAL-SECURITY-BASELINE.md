# FundB Global Security Baseline and Launch Gates

Status: security review plan; not a certification, penetration test, or claim that FundB is currently secure. This document changes no application code, database, Appwrite configuration, advertising configuration, or production deployment.

## Scope and protection boundary

FundB is intended for users in multiple countries. Security must be enforced by the server and reviewed per deployment region; a global audience does not make a client-side control trustworthy.

Keep these domains isolated:
- Authentication and account/profile.
- FundB Rewards API and any future rewards ledger.
- Guardian challenge service.
- Advertising and rewarded-ad verification.
- Future Wi-Fi partner entitlements.
- Future wallet and on-chain services.

Guardian and Wi-Fi must never receive write access to FUNDB balances, mining sessions, referrals, profile points, transaction history, wallet keys, or mining revenue. A Wi-Fi partner receives only the minimum session data needed to authorize its own hotspot.

Production branch `fundb-production-hardening` is out of scope for this review. No production changes are authorized by this document.

## Findings from the current staging-source review

### Confirmed strengths
- The Rewards API checks the authenticated Appwrite user through the Account endpoint before using the account ID for profile and mission operations.
- Mission submissions derive the user ID from the authenticated account rather than trusting a submitted user ID.
- Mission review actions are restricted to configured reviewer IDs; point approval remains disabled.
- Device registration stores a server-side HMAC digest rather than the raw installation token.
- Guardian challenges are encrypted, user-bound, and redeemed through a server-side replay-prevention marker.
- Guardian's documented scope excludes FundB rewards/profile writes; live AI voice and paid AI calls are disabled in the zero-cost staging mode.
- The Android manifest disables cleartext traffic and backup. The WebView wrapper must still be reviewed at its actual source path before release.

These are source-level observations, not proof that live permissions, runtime secrets, or production behavior are correct.

### Launch blockers and items requiring verification

1. **Staging branch protection — verify in repository settings.** The connected GitHub integration cannot read the branch-protection endpoint for `fundb-guardian-v2-clean-rebuild`, so this review cannot substantiate a `protected: false` claim or confirm required status checks. Inspect the repository rulesets/branch protection directly and require pull requests, independent review where possible, required CI checks, and no force pushes/deletions before accepting production-bound changes.
2. **Staging CI trigger — verified present; required-check enforcement still needs confirmation.** The current `.github/workflows/fundb-checks.yml` pull-request branch filter includes `fundb-guardian-v2-clean-rebuild`. PR #62 targeting that branch has a completed successful code-check run (#973, run ID `47256165529`). This proves the workflow ran for that PR, not that GitHub enforces it as a required status check. Confirm required-check enforcement in repository settings.
3. **Verify Appwrite Git deployment isolation.** A documentation-only Wi-Fi branch commit caused Appwrite deployment notifications for both Guardian staging and FundB Rewards API. Confirm each Appwrite Function's connected repository, branch, source directory, entrypoint, deployment trigger, and scopes. Feature branches must not be able to deploy to a live Rewards API. Guardian must use its separate staging function and dedicated challenge table.
4. **Function credential handling — source pattern matches Appwrite's documented runtime model; live scopes still unverified.** Both `appwrite-function/index.js` and `appwrite-function/guardian-v2/index.js` read the per-execution `x-appwrite-key` header, and neither accepts a privileged key from the JSON body. Appwrite's Functions documentation states that it injects an ephemeral API key into this header at execution time and that its permissions are controlled by each function's Scopes setting. This is the documented pattern, not evidence of the actual live function scopes or deployment identity. In the Appwrite Console, verify the Rewards API has only its documented minimum scopes, Guardian has only the dedicated challenge-table scopes, and no long-lived API key is stored in source or passed by browser code. Never accept a privileged API key from browser JSON, query parameters, or caller-controlled custom fields.
5. **Review database permissions live.** Confirm users can read only their own permitted rows and cannot directly create/update reward, referral, profile-balance, device-status, transaction, Guardian challenge, or Wi-Fi entitlement records. Privileged writes must go through narrowly scoped server functions. API-key requests bypass row/table permissions, so function scopes and server authorization are critical.
6. **Add real anti-abuse controls.** Device registration currently proves possession of a browser-generated installation token, not a unique physical device or a genuine human. Add server-side rate limits, abuse signals, cooldowns, and review paths. Consider Android Play Integrity attestation for supported Android builds, validated server-side; do not use IP address or shared Wi-Fi alone as proof of duplicate identity.
7. **Add endpoint rate limits and replay protections.** Protect sign-up, login, password recovery, profile sync, mission submission, Guardian challenge creation/answer, ad verification, referral attribution, and future Wi-Fi pass issuance. Use atomic idempotency records and uniqueness constraints for any future reward or ad transaction.
8. **Test administrator protection.** Verify the configured admin ID list is stored only as server-side environment configuration, has no client-editable path, and that ordinary users cannot call review/queue actions. Add tests for missing, malformed, and unauthorized admin configuration.
9. **Test session lifecycle.** Verify session expiry, logout, revoked JWTs, multiple sessions, password reset, account suspension, and new-device alerts. Do not treat client-side logout UI as proof that a provider-side Wi-Fi session was revoked.
10. **Complete Android/WebView review.** Verify HTTPS-only navigation, exact trusted host allowlist, no JavaScript bridge, external-link handling, safe file/content access, no exported components beyond the launcher, release build non-debuggable status, signing-key protection, and no secrets in APK assets or logs.
11. **Add supply-chain and repository controls.** Pin third-party GitHub Actions to reviewed immutable commit SHAs, review dependency updates, run dependency and secret scanning, keep build permissions read-only unless needed, and never expose signing keys or production secrets to pull-request workflows from untrusted branches.
12. **Add privacy and global readiness checks.** Minimize personal/device/location data, document retention and deletion, obtain required consent, review local laws and advertising availability by country, and do not advertise a feature in a country until its providers, legal basis, support and incident handling are ready.

## Required automated and manual tests

### Authentication and authorization
- Unauthenticated requests are rejected.
- A JWT from account A cannot read or modify account B's records.
- Expired/revoked JWTs fail.
- Caller-supplied user IDs, roles, balances, reviewer IDs, reward amounts, table IDs and status fields are ignored or rejected.
- Admin-only actions fail for all non-admin users.

### Fraud and abuse
- Duplicate accounts and device signals are handled through proportionate risk review, not a single shared-IP rule.
- Replayed ad callbacks, duplicate transaction IDs, forged client callbacks, repeated referral attribution and concurrent claims do not create duplicate rewards.
- Rate limits and cooldowns work under repeated requests.
- Suspicious activity is logged without passwords, JWTs, API keys, private keys, recovery phrases or unnecessary personal data.

### Data and service isolation
- Guardian cannot change profile, points, mining, referral, ledger or wallet records.
- Wi-Fi cannot access mining data, advertising accounts, wallets or unrelated profile fields.
- Provider credentials are server-side only and restricted to the provider integration.
- Users cannot directly write privileged database rows.

### Mobile and release
- Release APK is signed with the expected release key and is not debuggable.
- HTTPS certificate failures are rejected.
- WebView cannot navigate to untrusted origins or expose a JavaScript bridge.
- No sensitive secret is embedded in the APK, website bundle, logs or source repository.

### Operational verification
- Run unit tests, static analysis, dependency scanning, authenticated staging integration tests, and an independent security review before enabling any financial/reward function.
- Record test evidence and unresolved findings. A green build alone is not a penetration test or proof of security.

## Global rollout gates

A country can be enabled only after:
1. Legal and privacy review for that jurisdiction.
2. Supported authentication, email delivery, and user support.
3. Country-specific ad-network availability and policy approval.
4. Abuse monitoring and incident response coverage.
5. Tested provider coverage for any location-based service such as Wi-Fi.
6. Published, understandable terms and clear preview/disabled status for features not yet live.

## Non-negotiable safety rules

- No guaranteed earnings, token value, airdrop, or mining credit claims.
- No deposits, withdrawals, custody wallet, or private-key handling until separately designed and independently audited.
- No reward credit based solely on client-side UI, timers, button taps, or unverified ad callbacks.
- No production merge or deployment based only on a successful preview build.
- No provider, partner, moderator, or Guardian service gets broad access to FundB Mining revenue or balances.
- Preserve the current `FUNDB $0.00` testnet/no-cash-value presentation until an independently reviewed, legally approved product change is made.

## Reference standards

Use OWASP MASVS/MASTG for Android/mobile security and OWASP ASVS for server-side application controls. Appwrite permissions, API-key scopes, session limits, and abuse/rate-limit behavior must be checked against the actual deployed project configuration.

- OWASP MASVS: https://mas.owasp.org/MASVS/
- OWASP MASTG: https://mas.owasp.org/MASTG/
- Appwrite authentication security: https://appwrite.io/docs/products/auth/security
- Appwrite abuse protection: https://appwrite.io/docs/advanced/security/abuse-protection

