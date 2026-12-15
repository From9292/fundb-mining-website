# FundB Mining — Community Preview

FundB Mining is a mobile-friendly community app prototype. This repository contains the front-end site and the Appwrite profile and mission API source.

## Repository layout

- `index.html` — app interface and Appwrite email/password authentication.
- `manifest.webmanifest` — installable web-app metadata.
- `sw.js` — service worker and static asset cache.
- `assets/` — FundB branding.
- `appwrite-function/` — Node.js source for the FundB Rewards API function.

## Current project status

The interface is a preview, not a live earning, custody or payment platform. The dashboard displays `FUNDB $0.00` as a zero-value preview indicator; it is not cash, cryptocurrency, a guaranteed exchange rate or withdrawable funds. Browser-only mining credits and daily local claims are disabled.

The Appwrite profile function verifies a signed-in account and loads or initializes a profile. The mission API accepts authenticated submissions for review; mission approval and point crediting remain disabled. The following are not production-enabled:

- Rewarded advertisements and server-verified ad callbacks
- Mining sessions and server-authoritative reward calculations
- Daily rewards and task completion credits
- Referral bonuses (the profile API supports referral attribution only; no referral rewards are issued)
- Wallet address issuance, deposits, transfers, withdrawals, BEP-20 token issuance or exchange conversion
- Customer support ticketing, notifications and global moderation

Do not promise users earnings, guaranteed token value, token allocation or withdrawals until those services have been implemented, tested and approved for launch.

## Deployment and Appwrite configuration

The Cloudflare Pages site is connected to this repository. The `fundb-production-hardening` branch is the production-hardening working branch; confirm the actual Pages deployment and domain before announcing a release.

The Appwrite function source is separate from the static Pages deployment. Use the existing Appwrite function **FundB Rewards API** with `appwrite-function` as its source directory and `index.js` as its entrypoint. Configure the required API key scopes in the Appwrite Console and preserve the existing project, database, tables, environment variables and user data. Do not create a duplicate project, database or profile table.

The function reads the database identifier from `FUNDB_DATABASE_ID`, then the legacy `FUNBDATAID` setting, and finally falls back to the literal `fundB_database`. Keep the working value already configured in the existing Appwrite function; do not replace it with a guessed identifier. The profile table defaults to `profile`, and the mission-submissions table defaults to `fundb_mission_submissions`, unless their corresponding environment variables are set.

Never store Appwrite API keys, user passwords, session tokens or JWTs in this repository. Configure secrets and allowed website origins in the Appwrite Console.

## Transaction history (read-only)

The authenticated `transactionHistory` action discovers the exact `FundB Transactions` table by display name in the configured database. It uses the internal table ID returned by Appwrite; do not set a separate `FUNDB_TRANSACTIONS_TABLE_ID` variable. The function fails closed if the exact table is missing or more than one table has that name.

The read-only endpoint queries the latest 50 rows belonging to the Appwrite-authenticated user. The owner filter is derived from the verified Appwrite identity, not from a user ID supplied in the browser. It does not create transactions, award points or enable deposits, withdrawals, transfers or mining rewards. The wallet history display is read-only.

If the table is not present or its schema is not ready, transaction history will report an error; do not create a guessed schema or change existing transaction data just to clear the message. Confirm the existing Appwrite table and its attributes before making any schema change.

## Wallet activation requirements

Wallet features must remain disabled until all relevant components are selected, implemented and tested:

1. **Receive address:** the selected target is BNB Smart Chain (BSC), using the BEP-20 token standard (mainnet chain ID 56; BSC Testnet chain ID 97; native gas asset BNB). This is a network decision only—not a deployed token. Select a wallet/custody model; deploy and independently verify the BEP-20 contract; issue addresses through a trusted provider or audited wallet implementation; test address ownership, deposit monitoring and confirmations.
2. **Withdrawal address:** support BNB Smart Chain only for the initial target; validate the BSC address format and require users to confirm the network; verify account ownership and user confirmation; implement risk checks, limits, fee disclosure, secure payout signing and reconciliation. Keep withdrawals disabled until all components are live and tested.
3. **Internal transfer:** implement a server-authoritative balance ledger with atomic debit/credit, unique idempotency keys, authorization, rate limits, fraud controls and immutable audit records.
4. **Transaction history:** write ledger entries only from trusted server processes and show each signed-in user only their own entries.

Never request or store users' seed phrases or private keys in the website or Appwrite profile. Do not enable a button until its complete server-side workflow has passed end-to-end tests. No existing balances or profile data should be migrated or reset as part of wallet development.

## Advertising compliance

Do not incentivize users to view or click ordinary AdSense ads. If points are later offered for ads, use only a provider and rewarded-ad format that explicitly permit incentivized rewards and verify rewards server-side. Keep ordinary non-incentivized ads separate.

## Release checklist

Before a public earning or wallet launch, complete server-side transaction ledgering, idempotency, rate limiting, abuse prevention, ad-provider verification, referral verification, wallet reconciliation, payout-provider integration, privacy and terms review, support procedures and end-to-end testing.


## FundB Media creator platform status

The current Media creator interface is a staged preview. It includes navigation for Home, Explore, Shorts, Following, Library, Upload, Channel, Creator Studio, and Revenue. Video selection and local playback preview work in the browser. Draft metadata and channel details are stored locally on the current device only; the video bytes are not uploaded, and these local details are not visible to other members.

Public publishing, long-video storage/transcoding/delivery, search, comments, likes, subscriptions, playlists, watch history, live streaming, creator analytics, moderation queues, and payouts are **not active** until the secure backend and provider services are deployed and tested. Do not represent the Media preview as a live YouTube replacement.

Recommended production architecture:
- Keep Appwrite for authenticated identities, channel metadata, video records, comments, subscriptions, reports, moderation state, and creator payout ledger.
- Use a dedicated video platform such as Cloudflare Stream for direct creator uploads, resumable large uploads, encoding, adaptive playback, and delivery. The browser must receive only a short-lived one-time upload URL from a server function; never expose provider API tokens in frontend code.
- Add upload quotas, duration and file validation, copyright declarations, abuse reporting, moderation review, rate limits, signed playback where needed, and deletion/appeal workflows before public uploads open.
- Launch monetization only after ad/payment provider approval, creator eligibility, fraud detection, clear platform/creator revenue shares, tax and payout handling, and public terms are ready. Never pay for views, clicks, or ad watching in a way that violates provider policies. Media revenue must remain separate from FUNDB mining balances.

The Appwrite Free plan is not an appropriate long-term video hosting layer: its current listed limits include 2GB storage and 5GB bandwidth, so video delivery requires a separate provider and budget. See the official [Appwrite pricing](https://appwrite.io/pricing) and [Cloudflare Stream upload documentation](https://developers.cloudflare.com/stream/uploading-videos/).


## FundB Media monthly creator achievement rules (planned; not active)

- A creator qualifies when at least one video on that creator's channel reaches **700 valid video views and 500 unique viewer accounts in the same calendar month**.
- A qualifying creator is eligible for **250 FUNDB once per creator account per calendar month**, after server-side fraud review. Multiple qualifying videos do not multiply the monthly award.
- The metric is valid video views plus distinct authenticated viewer accounts; **500 watch hours are not required**. Ad impressions, ad clicks, and rewarded-ad interactions never count toward the target.
- Exclude creator self-views, repeated playback loops, bots, suspicious devices/accounts, and other invalid traffic. Do not trust client-submitted counters; calculate eligibility from authenticated server-side playback events and an auditable monthly ledger with idempotent reward credits.
- The creator achievement is funded separately by a capped FundB reward reserve. It is not an AdMob/AdSense reward, not a Google revenue share, and must never require creators to access FundB's Google publisher accounts. Do not promise more monthly awards than the reserve can cover.
- The award is **not active** in this preview. Do not issue credits until the video backend, analytics, fraud controls, reward ledger, funded reserve, published terms, and testnet/mainnet status are implemented and independently tested. Until then, display it as planned only. Testnet FUNDB has no market price or cash value and is not withdrawable.
- Google-served rewarded ads must not offer transferable cryptocurrency as the ad reward; ordinary ad viewing/clicking must never be incentivized. Keep the creator achievement completely separate from Google ad interactions and comply with current AdMob/AdSense policies.

