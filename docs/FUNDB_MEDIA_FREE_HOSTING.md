# FundB Media: free-first hosting and safety plan

Status: architecture plan only. No video storage provider has been connected, no account credentials have been added, and no paid service has been activated.

## Goal

Keep FundB Media free to join, upload within published limits, and watch during the pilot. Do not create surprise charges. Keep the existing FundB profile, mining, wallet, referral, and transaction-history paths unchanged.

## Proposed pilot architecture

- Cloudflare Pages: serves the existing FundB website and Media interface.
- Existing Appwrite project: authentication and small metadata records only (video title, creator ID, description, visibility, object key, status, timestamps, moderation state, and counters/aggregates).
- Cloudflare R2 Standard: candidate storage for original video files, using private buckets and short-lived upload/download authorization. R2 is not yet connected.
- Appwrite Function: authenticates the user, checks upload limits and ownership, creates short-lived upload authorization, records metadata, and accepts playback heartbeat events only after authentication.
- Creator Studio: reads only the signed-in creator's own video records and verified monthly aggregates.

Do not store video binaries in Appwrite's existing profile/mission database. Do not expose R2 access keys or Appwrite API keys to browser JavaScript, APKs, GitHub commits, or creator accounts.

## Free-quota guardrails

Cloudflare R2's published free tier currently includes 10 GB-month of Standard storage, 1 million Class A operations, 10 million Class B operations, and no R2 egress fee. Usage beyond the free allowance is chargeable. These limits and prices can change; check the provider dashboard before enabling uploads.

For a genuinely no-payment pilot:
- Set an application hard cap below the provider's free storage allowance (initial target: 8 GB total, leaving headroom).
- Enforce per-file, per-account, and total-storage limits on the server before issuing upload authorization.
- Do not enable automatic paid overages or a paid plan.
- Stop accepting new uploads before the cap is reached; existing videos remain viewable while safe.
- Add an owner-only usage panel and warning thresholds (for example 70%, 85%, 95%).
- Never delete creator videos silently to recover quota. Give notice and a clear retention policy.
- Use direct-to-storage uploads so large files do not pass through the Appwrite Function.
- Keep Appwrite for metadata, not video files; monitor its free bandwidth, storage, execution and realtime quotas separately.
- Disable comments/realtime fanout or batch updates if they threaten free-tier limits.

The free tier is a small pilot allowance, not unlimited hosting. It may support a controlled test community, not a worldwide YouTube-scale service.

## Video compatibility and playback

R2 stores objects; it does not provide Cloudflare Stream's automatic video transcoding, adaptive HLS/DASH packaging, or video-player pipeline. For the pilot, accept only documented browser-compatible MP4/H.264/AAC files, validate file type and size on the server, and test playback on Android Chrome and the FundB WebView. Unsupported formats must be rejected with a helpful message. Do not claim that every uploaded format will play.

If adaptive encoding, thumbnails, or large-scale delivery become necessary, evaluate a video service only after showing the owner its actual cost. Cloudflare Stream is a paid usage-based option; it must not be silently enabled.

## Upload and safety flow

1. Require a valid signed-in FundB session.
2. The function derives creator user ID from the verified Appwrite JWT, never from caller-supplied userId.
3. Check account status, file size/type, per-user quota, global quota, rate limits, and moderation policy.
4. Issue a short-lived upload authorization for one object key in a private bucket.
5. Browser uploads directly to storage; function does not proxy the file.
6. Verify object existence, size, and metadata server-side before marking a video pending review.
7. Only approved videos become publicly discoverable.
8. Provide report, block, takedown, copyright complaint, and admin moderation workflows before public launch.
9. Playback URLs are short-lived or delivered through a controlled access layer; never publish bucket write credentials.
10. Delete or revoke objects only through authenticated owner/admin actions and an auditable process.

## Monthly creator achievement (planned, not active)

A creator's video qualifies only if at least one video reaches 700 valid video views and 500 distinct viewer accounts in the same calendar month. The planned reward is 250 FUNDB once per creator account per month after server-side fraud review.

- Unique viewer accounts must be deduplicated by authenticated account; views and unique viewers are separate measures.
- Exclude creator self-views, repeated loops, bots, suspicious devices/accounts, and invalid traffic.
- Count only verified playback sessions; never accept browser-submitted counters as authoritative.
- Google ad impressions, ad clicks, and rewarded-ad events never count toward this achievement.
- This is not an AdMob/AdSense reward or creator access to FundB's publisher accounts.
- No token credits until a funded reserve, auditable idempotent ledger, fraud controls, public terms, and testnet/mainnet status are in place.
- Testnet FUNDB has no market price or cash value and is not withdrawable.

## Required secrets and owner actions before implementation

No credentials are requested or embedded in this plan. To connect R2 later, the owner must create an R2 bucket and a restricted token with only the required bucket permissions. Store secrets only in the existing Appwrite Function's encrypted environment settings. Never send secret values in chat or commit them to GitHub.

Before enabling any upload, confirm:
- the free R2 allowance is available on the owner's account and billing behavior is understood;
- the bucket is private and public listing is disabled;
- the function can create narrowly scoped, short-lived upload authorizations;
- quota enforcement and a no-new-upload fail-closed path pass tests;
- upload, playback, deletion, access control, and moderation tests pass;
- the app remains usable when quota is exhausted.

## Launch stages

1. Documentation and architecture review (this file).
2. Build and test isolated storage authorization and quota checks on a non-production branch.
3. Connect a private test bucket only after the owner creates it and stores credentials privately.
4. Test upload/playback with a small test video and multiple test accounts.
5. Add moderation and verified playback analytics.
6. Only then consider public creator uploads. Do not merge or deploy this work to production without explicit approval.

## Cost warning

The pilot can be kept within provider free allowances only by enforcing strict caps and monitoring usage. There is no honest way to promise unlimited long-form video hosting, transcoding, and global delivery for free. If the free quota fills, uploads must pause rather than silently generate a bill.
