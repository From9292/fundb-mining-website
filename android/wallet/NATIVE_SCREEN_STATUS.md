# Native wallet screen status

Status: **staging native wallet, read-only views, and fail-closed NodeReal MegaFuel EOA sponsored Send for tBNB/tFUNDB are implemented. The FundB policy is active on BSC Testnet, has a 0.01 tBNB balance, and the public synthetic FUNDB-transfer eligibility check returned true. Eligibility for an individual wallet and physical-device send verification remain outstanding. This is not a production wallet.**

## Mainnet target

FundB's planned mainnet/token launch target remains **December 2028**. This is a planning target, not a guaranteed launch date. The wallet remains testnet-only until all security, engineering, operational, legal and release gates below are independently completed and approved. Do not enable mainnet access, real-value custody or transactions ahead of that approval.

## Implemented on staging

- Native Android wallet Activity, separate from the FundB PWA WebView.
- No JavaScript interface or transfer of recovery phrases, private keys, or Keystore handles into the WebView.
- Local BIP-39 wallet creation and recovery phrase import using the pinned Trust Wallet Core dependency.
- BNB Smart Chain-compatible public address derivation.
- Recovery phrase storage encrypted with AES-256-GCM using an Android Keystore key and atomic file storage.
- Deliberate recovery phrase backup flow with acknowledgement and sensitive-screen protections.
- Public receive address display, manual copy, and QR code containing only the public address.
- Read-only tBNB and FUNDB balance lookups on BNB Smart Chain Testnet (chain ID 97).
- Bounded recent FUNDB Transfer event lookup with chain/contract metadata checks and confirmation threshold.
- Fail-closed behavior when an existing encrypted wallet cannot be unlocked; no silent replacement wallet.
- Separate six-digit FundB PIN gate after wallet-password or biometric authentication. The verifier is HMAC-SHA256 under an Android Keystore non-exportable key; PIN inputs are cleared, failed attempts trigger a temporary exponential delay, and forgotten PIN reset requires the existing wallet password to derive the same saved address.
- NodeReal MegaFuel EOA sponsorship flow for BNB Smart Chain Testnet (chain ID 97): check `pm_isSponsorable`, fetch the pending nonce from MegaFuel, locally sign a zero-gas-price legacy transaction with the existing wallet, and submit only the signed transaction to MegaFuel. Supports native tBNB and the fixed FUNDB testnet ERC-20 contract. Requires explicit on-device confirmation and never falls back to user-paid gas.
- Send entry is available only while the wallet is unlocked; if no active matching sponsor policy approves the transaction, the flow stops before signing or submission. A duplicate in-flight send guard prevents concurrent submissions.

## Verification status

- Android debug build: passed on the latest staging PR check. No APK was installed on the user's phone; release signing continuity remains a separate gate.
- Static wallet security smoke checks: passed.
- GitHub Actions run #350: Android API 29 and API 30 emulator jobs passed; payout/sponsor unit tests passed. Android debug build run #709 passed.
- Android emulator instrumentation: latest API 29 and API 30 suites completed successfully, including sponsored-send UI and zero-gas RLP signing tests.
- Live NodeReal policy: read-only metadata confirmed `FundB-Staging-Testnet`, sponsor `fundB`, BSC Testnet chain ID 97, activated, with `10000000000000000` wei (0.01 tBNB) remaining. The public endpoint approved a representative FUNDB transfer from a synthetic sender. This does not prove eligibility for a particular user's wallet or a completed real send.
- Physical-device testing and independent wallet security review: not completed.

Passing emulator tests confirms the covered test cases only. It does not establish that the wallet is production-ready or audited.

## Not implemented — do not represent these as available

- Complete deposit monitoring, native tBNB transaction history, full historical indexing, persistent confirmation tracking, or reorg handling.
- Durable transaction history, long-lived pending-state tracking, retry/replacement handling, and chain reorganization handling. The current sponsored-send flow performs only a bounded receipt poll.
- Swap, bridge, staking, and mining withdrawal.
- Automated Appwrite wallet synchronization or server-side custody.
- Biometric unlock on Android 10 and older, and durable transaction lifecycle/history/reorg handling.
- Mainnet support or real-value custody.

The displayed balances and token activity are testnet-only and have no cash value. Displaying a public receive address does not mean deposits are monitored or recoverable through FundB. Do not send real assets to this staging wallet.

## Release gates

Before enabling broader use or any real funds: verify and fund an approved BSC Testnet MegaFuel policy; test the full sponsored EOA flow on a physical device with a disposable test wallet; implement durable transaction lifecycle, deposit monitoring, confirmations and reorg handling; review Trust Wallet Core provenance, version pinning, licensing and ABI coverage; complete threat-model and recovery UX review; obtain an independent wallet/cryptography security review; and approve legal, compliance, incident-response and release procedures.

No mainnet or real-value transaction feature may be enabled until all release gates are approved. The December 2028 target does not override these gates. A successful APK build or CI check is not an audit.
