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
- `OPENAI_API_KEY`: required server-side for AI-generated country questions, AI answer grading and optional Realtime voice. Never expose it to the browser.
- `FUNDB_GUARDIAN_VOICE_MODEL`: optional Realtime model override; defaults to `gpt-realtime-2.1`.
- `FUNDB_GUARDIAN_MODEL`: optional model override; defaults to `gpt-6.2-astra`, which supports Responses API web search.

Never put these secrets in the browser, website source, Android assets, GitHub repository, or local storage.

## Actions

- `guardianQuestion`: requires a two-letter ISO country code and taskIndex 1–300. Uses the OpenAI Responses API with required web search to generate one simple factual question about the selected country. Questions may cover national history (for example, independence dates), national institutions, current officeholders, or recent national developments. The model must verify the fact with web sources; at least one cited HTTPS source is required. If OpenAI is not configured or returns HTTP 429 for quota/rate limits, a reviewed static national-history backup question is used for supported countries; the displayed topic is labelled “National History backup” followed by its publication date, without exposing an offline-backup diagnostic; it is not represented as live AI/current affairs. For unsupported countries the function returns a clear service-unavailable message while preserving the existing FundB session. The correct answer and explanation are kept inside the encrypted, user-bound challenge; they are not sent to the browser.
- `guardianAnswer`: uses the AI model to judge the user's answer against the hidden verified answer and explanation. It accepts reasonable equivalent wording, spelling variations, and abbreviations. Offline national-history backup questions use a basic exact-fact match. If AI grading becomes unavailable after an AI question has already been issued, Guardian uses a clearly labelled basic text match so the submitted challenge is not lost. The challenge is redeemed once, including replay protection.
- `guardianSentenceWord`: returns a cryptographically selected word and an encrypted, user-bound sentence challenge token that expires after seven days.
- `guardianSentenceCheck`: uses a basic English-language rule check for required-word presence, minimum length, terminal punctuation, and a common verb. Failed attempts do not consume the challenge; a successful attempt is redeemed once. This is not an AI assessment of meaning, grammar, identity, or intelligence.
- `guardianVoiceToken`: authenticates the existing FundB user, validates the selected country, and creates a short-lived (10-minute) OpenAI Realtime client secret using the server-side `OPENAI_API_KEY`. The main API key is never sent to the browser. The session is configured for spoken Guardian guidance, automatic turn detection and input transcription. Live voice starts only after the user explicitly taps the button and grants microphone permission. Realtime voice usage can incur OpenAI API charges; the UI does not start a session automatically. Task replay uses the selected country locale and falls back to the device's default installed speech voice if no matching language pack exists, rather than refusing playback. Typed answers remain available as an alternative.

The frontend presents three tasks in order: (1) the user selects a country; (2) Guardian AI asks two simple source-backed factual questions about that selected country, including national history and current affairs; (3) the user writes or speaks a sentence using Guardian's random word. There are no countdown timers. Current-affairs questions are generated and graded by AI using web-verified source context. Country selection is user-supplied context only.

## Important 300-task behavior

The API supports task sequence numbers 1–300 and accepts recent question texts to reduce repeats when generating subsequent questions. It generates each question on demand from live sources; it does **not** claim to contain a pre-written database of 300 verified questions. Challenge and sentence tokens are saved as encrypted payloads in the dedicated Guardian table. Successful redemption uses a deterministic server-side marker row so a challenge can be consumed only once, including concurrent replay attempts. Failed sentence attempts remain available until expiry so the user can correct the sentence. This is challenge replay protection, not a full distributed rate limiter or a rewards/security authorization control.

## Security and limitations

- Exact website origin allowlist; browser origins not listed are rejected.
- Every action requires an authenticated Appwrite user JWT, verified against the same existing FundB Appwrite project.
- No user-supplied user ID is trusted.
- No profile, reward, mining, referral, ledger, device registry, or wallet writes occur.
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
