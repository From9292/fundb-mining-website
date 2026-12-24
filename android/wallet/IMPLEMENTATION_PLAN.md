# FundB wallet implementation plan

Status: **staging implementation in progress — native wallet onboarding, separate six-digit PIN, up to five isolated wallet profiles, bounded read-only balances/history, and sponsored testnet Send with durable local send records are implemented in source. Deposit indexing, physical-device verification, independent audit and release gates remain open.**

Wallet work must remain separate from the existing FundB account/rewards service. Existing Appwrite accounts, mining sessions, claimed rewards, points, referrals, Guardian records, and mission records must remain untouched by wallet changes.

## 1. Product and custody decision

The current direction is a **non-custodial native Android wallet**. Recovery material is generated/imported and encrypted locally. FundB servers must never receive or store recovery phrases, private keys, raw signing material, or unencrypted backups.

FundB mining rewards and any future token balances are distinct concepts. Do not mix mining ledger values, user-owned on-chain assets, and business revenue. FUNDB testnet tokens have no cash value and do not represent guaranteed rewards.

## 2. Delivery stages

### Stage A — requirements and threat model
- Define supported countries, age requirements, user disclosures, support, and incident response.
- Document attacker capabilities: compromised/rooted device, malicious apps/overlays, phishing, clipboard/screenshot leakage, malicious RPC, replay, chain confusion, lost device, account takeover, and supply-chain compromise.
- Define recovery limitations and user responsibility in plain language.
- Obtain specialist review of the architecture before enabling real-value features.

Exit gate: approved threat model, chain scope, product disclosures, and jurisdiction review.

### Stage B — native security foundation (implemented on staging; verification ongoing)
- Keep wallet operations in native Kotlin, outside the WebView.
- Do not expose a JavaScript interface, Keystore object, signing API, or secret material to the WebView.
- Use the pinned Trust Wallet Core dependency for BIP-39/EVM wallet lifecycle, subject to provenance, license, maintenance, ABI, and test-vector review.
- Encrypt local recovery material with Android Keystore AES-256-GCM and atomic file storage.
- Exclude wallet storage from Android backup; protect sensitive screens; clear phrase input/display widgets when dismissed; never log or upload secrets.
- Fail closed if an existing wallet cannot be decrypted; do not offer an overwrite/create flow when stored wallet state is unreadable.
- Run unit, instrumentation, emulator, and physical-device tests. Do not silently downgrade protection on unsupported devices.

Exit gate: successful CI instrumentation tests, security review of module boundary, dependency selection, Keystore behavior, and supported-device matrix.

### Stage C — testnet wallet lifecycle (partially implemented)
Implemented on staging:
- Generate/import a BIP-39 wallet locally and derive its public EVM address.
- Display the recovery phrase only during a deliberate backup flow and require explicit backup acknowledgement.
- Display/copy the public receive address and generate a QR code containing only that public address.
- Read tBNB balance on BNB Smart Chain Testnet (chain ID 97).
- Read FUNDB token balance only after checking the selected contract deployment and 18-decimal metadata.

Still required before calling the testnet wallet lifecycle complete:
- Bounded FUNDB and native tBNB history pages are persisted in address-scoped atomic local snapshots. Submitted sponsored-send hashes and PENDING/CONFIRMED/REVERTED states are also persisted locally and can be rechecked against a 12-confirmation BSC Testnet receipt. Continuous deposit monitoring/crediting, complete lifetime indexing, automatic deposit reconciliation and reorg/replacement handling remain required.
- Native EOA sponsorship is implemented on staging through NodeReal MegaFuel's documented BSC Testnet flow: check `pm_isSponsorable`, obtain the pending nonce from MegaFuel, sign a zero-gas-price legacy transaction locally, and submit the signed bytes to the MegaFuel endpoint. The Send entry opens only while the wallet is unlocked; it supports tBNB and the fixed FUNDB testnet token contract and requires a fresh eligibility check plus explicit user confirmation before signing. No normal-gas fallback exists. This does not require ERC-4337 or wallet migration. The FundB policy is not yet proven live or funded, so real sponsorship eligibility remains conditional; no claim is made that a transfer can currently succeed. The current receipt poll is bounded and is not durable transaction tracking.
- Re-check chain ID, destination, asset, amount, sponsor eligibility and paymaster nonce immediately before signing. The flow has explicit user confirmation, a duplicate-submit guard, bounded receipt polling and durable local submitted/pending/confirmed/reverted records. Full cancellation/replacement, retry and reorg reconciliation remain required.
- Test on supported physical Android devices and review failure/recovery behavior.

Exit gate: repeatable end-to-end testnet tests, negative tests, recovery tests, and independent code review. No mainnet funds.

### Stage D — production readiness
- Complete independent wallet/cryptography audit and resolve all critical/high findings.
- Complete reproducible release build, dependency/SBOM and signing-key procedures, device compatibility testing, privacy review, support, and incident-response exercises.
- Confirm legal/compliance and provider requirements for each launch jurisdiction.
- Establish a documented security update and vulnerability disclosure process.
- Keep mainnet disabled until every gate is approved.

Exit gate: written approval from product, legal/compliance, and independent security reviewers.

### Stage E — limited mainnet rollout
- Start with one explicitly supported network and a small opt-in cohort only after all prior gates pass.
- Display clear network/asset labels, fees, irreversible-transfer warnings, and support contact.
- Monitor reliability and security without collecting secrets. Provide an emergency disable mechanism for app-side transaction initiation that does not falsely claim it can reverse on-chain transfers.
- Expand countries and networks only after separate compatibility and legal reviews.

## 3. Required security invariants

- No seed phrase/private key in Appwrite, browser storage, WebView, analytics, telemetry, logs, support tickets, or Git.
- No server-side signing or hidden transaction execution.
- No fabricated addresses, balances, confirmations, token prices, or withdrawal claims.
- No user asset balance may be counted as FundB revenue or owner funds.
- No mining points/rewards may be represented as cash or redeemable unless a separate lawful, funded program is approved.
- No chain may share assumptions about chain ID, address validation, fees, or RPC trust with another chain.
- Every transaction must be explicitly reviewed and approved by the user on-device.
- Wallet failures must fail closed; never silently substitute another network or asset.
- Wallet work must not mutate the existing Appwrite mining ledger, claimed rewards, referral relationships, or Guardian records.

## 4. Test matrix before release

- Published cryptographic vectors and deterministic derivation tests.
- Invalid/malformed recovery phrase cases.
- Keystore invalidation, device lock, app reinstall, backup/restore, and unsupported hardware cases.
- Wrong chain ID, wrong network, malformed address, token decimal, fee spike, and RPC outage cases.
- Transaction mutation between preview and signing, replay, duplicate submission, and broadcast timeout cases.
- Overlay/phishing, clipboard, screenshot, log, and crash-report leakage checks.
- Rooted/compromised device policy and minimum supported Android version tests.
- Accessibility, localization, low-bandwidth, and international date/number formatting tests.
- Independent review findings tracked to closure.

## 5. Current implementation snapshot

- Native Android wallet Activity: implemented on staging.
- BIP-39 wallet creation and recovery phrase import: implemented; emulator verification is in progress.
- Separate six-digit FundB PIN: implemented as a HMAC-SHA256 verifier protected by a non-exportable Android Keystore HMAC key; five failed attempts trigger an exponential temporary lockout. PIN unlocks the view only; signing still requires the wallet password.
- Up to five local wallet profiles: implemented with independent per-profile password vault files, Android Keystore legacy/biometric keys, public-address metadata and PIN credentials. The original primary profile storage names and cryptographic AAD remain unchanged.
- Encrypted local vault: implemented; emulator verification is in progress.
- Public receive address and QR: implemented.
- Read-only tBNB and FUNDB testnet balances: implemented in source; not a deposit-monitoring service.
- Bounded paginated read-only FUNDB and native tBNB transaction history: implemented in source and restored from address-scoped local snapshots. Sponsored send records persist the public hash and pending/confirmed/reverted state and support manual 12-confirmation rechecks. Continuous deposit monitoring, automatic crediting, full lifetime indexing and reorg/replacement reconciliation: not implemented.
- NodeReal MegaFuel EOA sponsorship path for tBNB and FUNDB testnet transfers: implemented in staging source; requires a matching active/funded policy and physical-device verification. Send performs live eligibility checks and fails closed; no user-paid gas fallback. Durable receipt/history and deposit/reorg tracking remain incomplete. Swap, bridge, staking, Buy and mining withdrawals: not implemented.
- Biometric unlock, configurable foreground inactivity lock, separate six-digit PIN and multi-wallet profile switching: implemented on staging; physical-device verification remains in progress.
- Mainnet support: not enabled.
- Independent wallet audit: not completed.

A successful APK build or static CI check alone is not evidence that custody is safe, transaction services work, or a release is approved.
