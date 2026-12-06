# FundB Global App Architecture & Appwrite Schema Plan

Status: design specification for the staging redesign. This document does not claim that new Appwrite tables or permissions have already been created.

## Product shell

- One authenticated SPA shell. Only one top-level page is visible at a time.
- Five primary destinations: Home / Mine, Missions & Guardian AI, FundB Learn / Media, Squad / Referrals, Account & Trust.
- Secondary destinations live in the drawer: Mining details, Inbox, Support, Statistics, Rankings, Passport, Wallet information, Connection Security, How FundB Works, Getting Started, Whitepaper, Roadmap, Trust Center, Privacy Notice and Terms.
- Sign-in and registration remain a single public gate. Guardian is an optional signed-in workflow inside Missions and must not gate account access.
- Keep the app usable without animation, video autoplay or heavy client libraries. Use system fonts, semantic HTML, native controls and progressive enhancement.

## Live preview versus roadmap

### Live preview / existing server workflows
- Appwrite email/password and Google OAuth authentication.
- Existing profile synchronization and referral handling through the authenticated FundB function.
- Five structured community mission submissions, saved through the existing server-reviewed mission submission workflow.
- Guardian three-stage verification UI and its separate Guardian service.
- Read-only wallet/network information and HTTPS/browser connection checks.
- Ten-question learning quiz. Completion is submitted as a dedicated `digital-safety-quiz` record through the existing mission-submission endpoint; the record is pending review and is not a reward.
- Three themes: FundB Original, Purple, Green & Ash. Language selector has a small built-in navigation dictionary with English fallback; the existing language provider remains optional for wider page translation.

### Roadmap / not live
- Public video hosting, upload processing, video feeds, creator channels, creator analytics and monetization.
- Creator waitlist database endpoint (the current form prepares an email request; it does not silently register a database record).
- Live token, on-chain rewards, custody wallet, deposits, transfers, withdrawals and reward-bearing advertisements.
- Any audit ledger migration or new identity verification programme.

## Appwrite database schema target

Database target: `fundB_database`. Use TablesDB with server-side Functions for privileged writes. The following are target schemas, not an instruction to rename or overwrite existing tables.

### 1. `users_profile`

| Attribute | Type | Rules |
|---|---|---|
| `userId` | string | Required; unique; Appwrite account ID |
| `displayName` | string | Optional; max 80 |
| `username` | string | Required; normalized lowercase; unique |
| `referralCode` | string | Required; unique; server generated |
| `referredBy` | string | Optional; immutable after initial attribution |
| `country` | string | ISO 3166-1 alpha-2 |
| `language` | string | BCP-47 language tag |
| `theme` | string | `original`, `purple`, or `green-ash` |
| `previewPoints` | integer | Non-negative preview-only display value; never cash |
| `createdAt` | datetime | Server timestamp |

Permissions: user can read and update only their own non-sensitive profile preferences. Profile creation, referral assignment, points changes and ownership fields are server-only. Do not grant client users collection/table-wide read access.

### 2. `missions_submissions`

| Attribute | Type | Rules |
|---|---|---|
| `submissionId` | string | Row ID; generated server-side |
| `userId` | string | Required; derived from verified Appwrite JWT |
| `missionType` | string | Allowlisted mission identifier |
| `evidenceText` | string | Required; maximum 2,000 characters |
| `status` | string | `pending`, `approved`, or `rejected` |
| `reviewerNotes` | string | Server/reviewer only |
| `submittedAt` | datetime | Server timestamp |

Permissions: owner may create a submission through the Function and read their own submissions. Client cannot set status, reviewer notes, approval, points or another user's ID. Reviewer decisions are server-authorized and audited. The current deployed workflow uses the existing `fundb_mission_submissions` table with legacy field names (`missionId`, `evidence`, `reviewer`, `rejectionReason`); retain that adapter until the live table and indexes are inspected and migrated safely.

The `digital-safety-quiz` mission type stores the quiz score and completion timestamp in this same reviewable submission path. It does not create or promise a token reward.

### 3. `guardian_verifications`

| Attribute | Type | Rules |
|---|---|---|
| `verificationId` | string | Server-generated row ID |
| `userId` | string | Required; verified account ID |
| `country` | string | ISO country code |
| `task1Score` | integer | Server-validated score |
| `task2Score` | integer | Server-validated score |
| `task3Sentence` | string | Validated sentence; minimize retention |
| `status` | string | `pending`, `passed`, or `needs_review` |
| `verifiedAt` | datetime | Server timestamp |

Permissions: no direct client writes. A Guardian Function validates and writes records. User may read only their own verification status. Keep challenge payloads encrypted and short-lived; do not duplicate raw sensitive evidence unnecessarily. The existing `guardian_challenges` store must not be renamed or deleted as part of this UI redesign.

### 4. `audit_ledger`

| Attribute | Type | Rules |
|---|---|---|
| `entryId` | string | Server-generated immutable row ID |
| `userId` | string | Required; affected account ID |
| `actionType` | string | Allowlisted event name |
| `delta` | integer | Signed integer; zero allowed for non-balance events |
| `reason` | string | Required, bounded explanation |
| `timestamp` | datetime | Server timestamp |

Permissions: append-only. No client create/update/delete. No reviewer update/delete. Only a narrowly scoped server Function may append entries; audit readers use a separately authorized read-only role. Never use the audit ledger as a client-controlled balance source. Any balance mutation must be atomic with its ledger entry and idempotency key.

### 5. `creator_waitlist` (roadmap)

| Attribute | Type | Rules |
|---|---|---|
| `waitlistId` | string | Server-generated ID |
| `userId` | string | Optional for public interest requests |
| `displayName` | string | Required; max 80 |
| `email` | string | Required; validated and access restricted |
| `creatorInterest` | string | Allowlisted category |
| `status` | string | `received`, `reviewing`, `invited`, `closed` |
| `submittedAt` | datetime | Server timestamp |

Do not enable this table until consent text, retention period, access controls, export/deletion handling and the dedicated Function are deployed. The current UI opens a pre-filled email draft instead of claiming a server-side registration.

## Security and compliance rules

1. Never expose an Appwrite API key or server credential in browser code.
2. Derive user identity from Appwrite's verified JWT; ignore caller-supplied `userId`, reviewer, status, balance or reward values.
3. Deny client writes to points, approvals, audit records, referral attribution and Guardian verification status.
4. Use exact-origin CORS allowlists for every staging and production hostname. A Cloudflare Pages wildcard in Appwrite platform settings does not automatically update a Function's own CORS allowlist.
5. Keep preview points non-transferable and clearly labelled as having no cash value.
6. No token, payout, mining, ad reward, wallet custody or exchange-listing claim may be shown as live before the complete server workflow and legal review exist.
7. Account deletion and retention must be implemented and tested across profile, missions, Guardian records, device registry and any future waitlist before claiming complete deletion.

## Safe migration order

1. Inspect the actual Appwrite database, table IDs, attributes, indexes and permissions.
2. Export a backup and record current table IDs.
3. Keep existing `profile`, `fundb_mission_submissions`, `guardian_challenges` and `fundb_device_registry` intact.
4. Add new tables only after verifying they are absent and confirming exact permissions.
5. Deploy and test Functions against a staging hostname explicitly allowed by both Appwrite platform settings and Function CORS.
6. Verify owner isolation, reviewer authorization, append-only ledger behavior, duplicate submissions and deletion handling.
7. Only then plan a reversible migration or adapter switch. Never rename or drop the existing production tables during a UI redesign.
