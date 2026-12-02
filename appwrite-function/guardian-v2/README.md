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
- `FUNDB_GUARDIAN_CHALLENGE_SECRET`: random secret of at least 32 UTF-8 bytes, stored only as an Appwrite Function secret. Required for the free staging configuration; it derives the AES-256-GCM challenge-token key. Do not rely on an OpenAI key as a fallback.
- `FUNDB_GUARDIAN_DATABASE_ID`: the dedicated Appwrite database ID for Guardian challenge persistence.
- `FUNDB_GUARDIAN_TABLE_ID`: the dedicated `guardian_challenges` table ID.
- `OPENAI_API_KEY` and `FUNDB_GUARDIAN_MODEL`: not required by the free fallback. No OpenAI Responses or Realtime requests are made by the free current-affairs or sentence task paths.

Never put these secrets in the browser, website source, Android assets, GitHub repository, or local storage.

## Actions

- `guardianQuestion`: requires a two-letter ISO country code and taskIndex 1–300. Fetches a country-scoped public Google News RSS feed, selects a recent headline, and provides its HTTPS article link. The question asks the user to summarize the reported event. The headline reference is encrypted in an AES-256-GCM challenge token and persisted only as an encrypted payload. The challenge expires after five minutes.
- `guardianAnswer`: compares significant words in the submitted answer with the hidden headline. A match is labelled `headline_match`; it is **not** independent verification of the full article, the user's understanding, or the truth of every claim. An insufficient keyword match does not pass.
- `guardianSentenceWord`: returns a cryptographically selected word and an encrypted, user-bound sentence challenge token that expires after 90 seconds.
- `guardianSentenceCheck`: uses a basic English-language rule check for required-word presence, minimum length, terminal punctuation, and a common verb. Failed attempts do not consume the challenge; a successful attempt is redeemed once. This is not an AI assessment of meaning, grammar, identity, or intelligence.
- `guardianVoiceToken`: intentionally returns `GUARDIAN_VOICE_FREE_FALLBACK`. The UI hides live AI voice while the no-cost version is active. Device speech synthesis and browser speech recognition may be used where supported; typed answers remain available.

The frontend presents three tasks in order: (1) user selects a country; (2) user summarizes a linked country-scoped news headline within 60 seconds; (3) user writes or speaks a sentence using Guardian's random word within 30 seconds. The current-affairs task is a headline keyword exercise, not a fact-check or identity verification. Country selection is user-supplied context only.

## Important 300-task behavior

The API supports task sequence numbers 1–300 and accepts recent question texts to reduce repeats when generating subsequent questions. It generates each question on demand from live sources; it does **not** claim to contain a pre-written database of 300 verified questions. Challenge and sentence tokens are saved as encrypted payloads in the dedicated Guardian table. Successful redemption uses a deterministic server-side marker row so a challenge can be consumed only once, including concurrent replay attempts. Failed sentence attempts remain available until expiry so the user can correct the sentence. This is challenge replay protection, not a full distributed rate limiter or a rewards/security authorization control.

## Security and limitations

- Exact website origin allowlist; browser origins not listed are rejected.
- Every action requires an authenticated Appwrite user JWT, verified against the same existing FundB Appwrite project.
- No user-supplied user ID is trusted.
- No profile, reward, mining, referral, ledger, device registry, or wallet writes occur.
- Guardian's current-affairs result is a headline keyword comparison only. It is not independent fact verification, KYC, proof of location, fraud detection, account eligibility, or grounds to award FUNDB.
- The free sentence result is a basic English structure check, not an AI assessment.
- OpenAI-powered current-affairs, sentence assessment, and Realtime voice are disabled in free mode; no paid API credits are required for the fallback task paths.
- The country is self-selected context, not proof of the user's physical location.

## Local tests

Run from `appwrite-function`:

```sh
node --test test/guardian-v2.test.js
```

These tests use mocked Appwrite rows, account responses, and public news feed responses. They do not prove that the live Appwrite table permissions, function API-key scopes, public RSS feed availability, browser login, or Android browser speech support are configured. Those require staging integration tests.
