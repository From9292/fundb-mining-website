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
- `OPENAI_API_KEY`: permanent OpenAI API key stored only as an Appwrite Function secret
- `FUNDB_GUARDIAN_CHALLENGE_SECRET`: random secret of at least 32 UTF-8 bytes, stored only as an Appwrite Function secret. Required for the dedicated staging configuration; it is used to derive the AES-256-GCM challenge-token key.
- `FUNDB_GUARDIAN_DATABASE_ID`: the dedicated Appwrite database ID for Guardian challenge persistence.
- `FUNDB_GUARDIAN_TABLE_ID`: the dedicated `guardian_challenges` table ID.
- `FUNDB_GUARDIAN_MODEL`: optional; defaults to `gpt-6.2-astra`

Never put these secrets in the browser, website source, Android assets, GitHub repository, or local storage.

## Actions

- `guardianQuestion`: requires a two-letter ISO country code and taskIndex 1–300. Generates one current-affairs question using required live web search, extracts HTTPS citations, and encrypts the hidden reference answer in an AES-256-GCM challenge token. The encrypted challenge token expires after 90 seconds, bounding how long a generated question can be submitted. The encrypted token is persisted in the dedicated Guardian table; plaintext reference answers are never stored.
- `guardianAnswer`: checks a submitted answer against the encrypted challenge and current web evidence. A pass requires verdict `supported` and at least one HTTPS citation. Partial, incorrect, or inconclusive answers never pass.
- `guardianSentenceWord`: returns a cryptographically selected word and an encrypted, user-bound sentence challenge token that expires after 90 seconds.
- `guardianSentenceCheck`: requires the matching unexpired, user-bound sentence token and exact word before asking the model to assess meaning and intelligibility.
- `guardianVoiceToken`: creates a short-lived Realtime client secret. The permanent API key stays on the server. The browser connects by WebRTC with microphone permission, and the frontend closes the peer connection and microphone tracks when voice is stopped.

The frontend presents three tasks in order: (1) user selects and confirms a country; (2) user answers one live current-affairs question within 15 seconds; (3) user writes or speaks a meaningful sentence using Guardian's random word within 15 seconds. A separate optional Realtime voice session supports natural speech conversation. The question and sentence tasks remain the authoritative scored interactions; the general voice conversation does not verify facts.

## Important 300-task behavior

The API supports task sequence numbers 1–300 and accepts recent question texts to reduce repeats when generating subsequent questions. It generates each question on demand from live sources; it does **not** claim to contain a pre-written database of 300 verified questions. Challenge and sentence tokens are saved as encrypted payloads in the dedicated Guardian table. Redemption uses a deterministic server-side marker row so a challenge can be consumed only once, including concurrent replay attempts. This is challenge replay protection, not a full distributed rate limiter or a rewards/security authorization control.

## Security and limitations

- Exact website origin allowlist; browser origins not listed are rejected.
- Every action requires an authenticated Appwrite user JWT, verified against the same existing FundB Appwrite project.
- No user-supplied user ID is trusted.
- No profile, reward, mining, referral, ledger, device registry, or wallet writes occur.
- Guardian's current-affairs verdict is educational verification only. It is not KYC, proof of location, fraud detection, account eligibility, or grounds to award FUNDB.
- Live AI features return unavailable when secrets are missing; they never simulate success.
- The country is self-selected context, not proof of the user's physical location.

## Local tests

Run from `appwrite-function`:

```sh
node --test test/guardian-v2.test.js
```

These tests use mocked Appwrite row and account responses and do not prove that the live Appwrite table permissions, function API-key scopes, OpenAI secret, browser login, microphone, or Realtime audio are configured. Those require staging integration tests.
