# FundB Guardian v2 — isolated staging function

This is a separate Appwrite Function source folder. It is intentionally independent of `appwrite-function/index.js` (FundB Rewards API). It does not read or write FundB profiles, points, referrals, mining sessions, transaction history, or wallet records.

## Intended deployment

Use the already separate Appwrite Function **FundBGuardianStagingAPI** for staging only after confirming its Appwrite Git integration uses source directory `appwrite-function` and entrypoint `guardian-entry.js`. Do not change the existing FundB Rewards API entrypoint (`index.js`), and do not delete the previous Guardian staging function until v2 is tested.

- Function source directory: `appwrite-function`
- Entrypoint: `guardian-entry.js` (this wrapper loads `guardian-v2/index.js`)
- Keep the existing FundB Rewards API entrypoint as `index.js`.
- Runtime: Node.js 20 or newer
- Build command: none (Node built-ins only)
- Execute access: authenticated users only
- Required Appwrite function API-key scopes: `rows.read` and `rows.write` for the dedicated Guardian challenge table only. Do not grant these scopes to the FundB Rewards API just for Guardian.

## Required server-side environment variables

- `APPWRITE_FUNCTION_PROJECT_ID`: supplied automatically by Appwrite
- `APPWRITE_FUNCTION_API_ENDPOINT`: supplied automatically by Appwrite, expected to end in `/v1`
- `FUNDB_GUARDIAN_CHALLENGE_SECRET`: random secret of at least 32 UTF-8 bytes, stored only as an Appwrite Function secret. Required for AES-256-GCM challenge-token encryption.
- `FUNDB_GUARDIAN_DATABASE_ID`: the dedicated Appwrite database ID for Guardian challenge persistence.
- `FUNDB_GUARDIAN_TABLE_ID`: the dedicated `guardian_challenges` table ID.
- `OPENAI_API_KEY`: optional for the zero-cost Guardian onboarding flow. It is required only if the optional AI current-affairs generation/grading path or the AI customer-support action is enabled. The customer-support action sends each submitted question to OpenAI and incurs provider usage charges. Keep the key only in Appwrite Function secrets, verify the configured model is available to the project, and set an appropriate provider-side spending limit. Do not add paid credentials merely to make offline onboarding work.

Never put these secrets in the browser, website source, Android assets, GitHub repository, or local storage.

## Actions

- `guardianQuestion`: requires a two-letter ISO country code and taskIndex 1–300. Zero-cost mode never calls a paid AI provider. If a reviewed local national-history fact exists, it creates an encrypted, user-bound history challenge. Otherwise it creates a clearly labelled country-selection backup check so no supported country is blocked. The country-selection check confirms only that the user can repeat the selected country; it is not a current-affairs, residence, or identity check. These offline checks do not claim to be live news or AI-generated questions.
- `guardianAnswer`: checks offline national-history answers against the stored reference fact. Country-selection backup checks compare the submitted country name or two-letter code with the selected country. Older unexpired AI challenges are checked with a local exact-fact matcher after upgrade; no AI grading request is sent. The challenge is redeemed once, including replay protection.
- `guardianSentenceWord`: returns a cryptographically selected word and an encrypted, user-bound sentence challenge token that expires after seven days.
- `guardianSentenceCheck`: uses a basic English-language rule check for required-word presence, minimum length, terminal punctuation, and a common verb. Failed attempts do not consume the challenge; a successful attempt is redeemed once. This is not an AI assessment of meaning, grammar, identity, or intelligence.
- `guardianVoiceToken`: validates the selected country and returns a clear unavailable response because metered conversational AI voice is disabled in zero-cost mode. Country and instruction playback uses the browser/device speech engine with bundled locale text; actual voice availability and pronunciation depend on the user's installed Android speech engine. Speech recognition is browser-dependent, so typed answers remain the reliable alternative.
- `customerSupportChat`: requires an authenticated existing FundB session and a message of 1–1,200 characters. It uses the server-side OpenAI key to answer general FundB product questions, with a 350-token output cap and a best-effort per-instance limit of five requests per user per minute. It cannot read or change profiles, balances, referrals, mining sessions, wallets, devices, or transactions. It must not request passwords, one-time codes, seed phrases, private keys, payment details, or identity documents. Messages are sent to OpenAI to generate a response; members are warned not to include sensitive information. This action is metered and is not part of zero-cost mode.

The frontend presents three tasks in order: (1) the user selects a country; (2) Guardian uses the free offline country task available for that selection—reviewed national-history questions for countries with a stored fact, otherwise a country-selection confirmation; (3) the user writes or speaks a sentence using Guardian's random word. There are no countdown timers. Zero-cost mode does not provide live current-affairs research, AI grading, or conversational AI voice. Country selection is user-supplied context only.

## Important 300-task behavior

The API accepts task sequence numbers 1–300 for session progression. In zero-cost mode, this does **not** mean 300 unique questions: national-history prompts rotate a small set of wording variants for a stored fact, while country-selection fallback repeats the selected-country check. Do not describe this as a 300-question knowledge bank or as live current affairs. Challenge and sentence tokens are saved as encrypted payloads in the dedicated Guardian table. Successful redemption uses a deterministic server-side marker row so a challenge can be consumed only once, including concurrent replay attempts. Failed sentence attempts remain available until expiry so the user can correct the sentence. This is challenge replay protection, not a full distributed rate limiter or a rewards/security authorization control.

## Security and limitations

- Exact website origin allowlist; browser origins not listed are rejected.
- Every action requires an authenticated Appwrite user JWT, verified against the same existing FundB Appwrite project.
- No user-supplied user ID is trusted.
- No profile, reward, mining, referral, ledger, device registry, or wallet writes occur.
- Customer-support replies are general AI guidance, not account investigations or account actions. Account-specific matters must be escalated to the official human support channel. The per-instance throttle is only a best-effort abuse guard and is not a distributed quota or spending limit.
- AI current-affairs answers are judged against source-backed question context, but this is an educational verification task, not KYC, proof of location, fraud detection, account eligibility, or grounds to award FUNDB.
- The free sentence result is a basic English structure check, not an AI assessment.
- OpenAI-powered country question generation and answer grading require a valid server-side API key and available API quota, and incur API usage costs. When the AI service is not configured or is unavailable due to quota/rate limits, supported countries receive a clearly labelled national-history backup question; answer grading falls back to a clearly labelled basic text match if an AI-issued challenge has already been submitted. These fallbacks are not live AI. Sentence checks remain basic English structure checks, not AI grammar or meaning assessments. Optional Realtime voice is a spoken assistant only; it does not grade or approve verification tasks.
- The country is self-selected context, not proof of the user's physical location.

## Local tests

Run from `appwrite-function`:

```sh
node --test test/guardian-v2.test.js
```

These tests use mocked Appwrite rows, account responses, and OpenAI Responses API results. They do not prove that the live Appwrite table permissions, function API-key scopes, OpenAI billing/key configuration, browser login, or Android browser speech support are configured. Those require staging integration tests.
