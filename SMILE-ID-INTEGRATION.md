# FundB Smile ID integration plan

## Current release policy

Smile ID is the selected identity-verification provider for FundB. Integration preparation is limited to the staging branch.

**Identity verification is intentionally disabled before the FUNDB token launch.** The launch gate is not enabled, no KYC workflow is presented to members, and no user identity documents, NIN, BVN, selfies, or biometric templates are collected by this preparation work.

The existing Appwrite sign-in, profile data, and FUNDB $0.00 preview balance remain separate from KYC. A Smile ID result must never create FUNDB tokens, mining credits, referral rewards, or wallet value.

## What is implemented in this preparation stage

The authenticated FundB Rewards API accepts the `smileIdStatus` action. It returns only:

- provider name and sandbox environment label;
- whether the four expected server-side configuration values are present;
- explicit `verificationEnabled: false`, `launchGateEnabled: false`, and `canStartVerification: false` values.

It does not call Smile ID, create a job, receive documents, store identity data, or change a member's access. Missing configuration is reported as not ready; it is never treated as a successful verification.

## Server-side configuration names reserved for the integration

When the sandbox partner account is created, configure these as **secret environment variables** on the Appwrite Function, not in browser JavaScript or committed files:

- `FUNDB_SMILE_ID_PARTNER_ID`
- `FUNDB_SMILE_ID_API_KEY`
- `FUNDB_SMILE_ID_SIGNATURE_KEY`
- `FUNDB_SMILE_ID_CALLBACK_URL`

Use sandbox credentials only. Do not add production credentials until FundB has completed provider onboarding, privacy/legal review, end-to-end sandbox testing, and an explicitly approved launch change.

## Required implementation before any member verification is enabled

1. Confirm the current Smile ID hosted Web SDK / Web Integration contract and the products enabled for FundB's partner account.
2. Add an authenticated server endpoint that creates a unique, server-generated job ID bound to the Appwrite-authenticated user. Never trust a browser-supplied account ID or job result.
3. Generate Smile ID authorization tokens/signatures on the server. Never expose the API key or signature key to the browser.
4. Receive callbacks at the configured HTTPS Appwrite endpoint, verify the Smile ID response signature using the official SDK/algorithm, reject invalid signatures, and make callback processing idempotent.
5. Persist only the minimum verification metadata required (provider job reference, authenticated account ID, decision/status, timestamps, and review state). Do not retain document images, selfie payloads, full ID numbers, or unnecessary personal data in FundB.
6. Support pending/manual review, failure, retry, provider outage, duplicate callback, and user appeal paths. A timeout or unknown result must remain pending—not pass.
7. Add explicit consent, privacy notice, retention/deletion policy, access controls, and an operational support process before real user data is collected.
8. Keep KYC separate from token issuance, balances, mining, referrals, and wallet actions.
9. Test approved, rejected, pending, malformed signature, replayed callback, timeout, and provider-unavailable cases in sandbox.
10. Only after the FUNDB token launch and a separately approved release, enable KYC presentation and any server-enforced KYC policy for the specifically named regulated or launch features.

## Sandbox notes

Smile ID's current help guidance says sandbox jobs are free after creating a portal account. It also says NIN and BVN verification are restricted until partner KYC is complete and the provider wallet is funded; use the provider's permitted sandbox test document types and test identities until then. Confirm supported Nigerian document types and products inside the FundB partner portal before choosing the final flow.

## Verification status

This document describes a safe integration plan, not a completed provider integration. No Smile ID account or credentials are connected yet. The status endpoint is a configuration-readiness check only. The actual hosted verification flow, callback signature validation, persistent verification records, and live provider tests remain unimplemented until sandbox credentials and the exact partner-enabled product contract are available.
