# FundB Guardian API (staging)

This is a separate, Guardian-only Appwrite Function. It reuses the tested
FundB API implementation but exposes only `guardianFactCheck` and
`guardianVoiceToken`. The wrapper rejects profile, referral, mission, device,
transaction, wallet, and all other actions before they reach the shared handler.

## Create the staging function

Create a separate Appwrite Function with ID `FundBGuardianStagingAPI`.
Do **not** change or redeploy the existing `FundBRewardsAPI` function to test
Guardian. Configure:

- Runtime: Node.js 26 (or the supported Node runtime configured for this project)
- Function root directory: `appwrite-function`
- Entrypoint: `guardian/index.js` (the shared handler at `index.js` must remain inside this deployed source bundle)
- Build command: `npm install`
- Execution access: `Users` only; never `Any`
- No database scopes are required by the Guardian-only actions.

Appwrite supplies `APPWRITE_FUNCTION_PROJECT_ID`, `x-appwrite-key`, and
`x-appwrite-user-jwt` at execution time. The handler verifies the JWT against
the Appwrite Account endpoint before calling OpenAI.

## Required server-side secret

Add `OPENAI_API_KEY` as a secret in this staging function's environment
variables. Never put the permanent key in the website, Android app, repository,
or chat. Optional variables:

- `FUNDB_GUARDIAN_MODEL` (default: `gpt-6.2-astra`)
- `FUNDB_GUARDIAN_VOICE_MODEL` (default: `gpt-realtime-2.1-mini`)
- `FUNDB_ALLOWED_ORIGIN` (comma-separated exact origins; the default includes
  the Guardian feature-branch Pages preview host)

The voice action returns only a short-lived Realtime client secret. The
fact-check action requires live web search and returns HTTPS citations. An
unverified result does not pass the Guardian onboarding task.

## Safety boundary

This function is not identity verification, proof of physical location, fraud
detection, or financial eligibility. It cannot credit FUNDB, unlock mining,
approve referrals, or perform wallet/transaction operations. Keep the existing
`FundBRewardsAPI` deployment unchanged while testing this function.
