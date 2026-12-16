# Native wallet screen status

Status: **staging testnet wallet onboarding and read-only wallet views are implemented; Android emulator verification passed. This is not a production wallet.**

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

## Verification status

- Android preview APK build and upload: passed on staging (the available APK was built before the latest workflow-only KVM change; app source was unchanged by that workflow change).
- Static wallet security smoke checks: passed.
- GitHub code checks: passed on staging commit `f79babb77f8f01878df1da85c4bb4a754fcf141b`.
- Android emulator instrumentation: **15 tests passed, 0 failures, 0 errors, 0 skipped** in workflow run [49779869850](https://github.com/From9292/fundb-mining-website/actions/runs/49779869850).
- Physical-device testing and independent wallet security review: not completed.

Passing emulator tests confirms the covered test cases only. It does not establish that the wallet is production-ready or audited.

## Not implemented — do not represent these as available

- Complete deposit monitoring, native tBNB transaction history, full historical indexing, persistent confirmation tracking, or reorg handling.
- Transaction construction, fee estimation, on-device signing, broadcast, or receipt tracking.
- Send, swap, bridge, staking, or wallet withdrawal.
- Automated Appwrite wallet synchronization or server-side custody.
- Biometric/app-lock authentication policy.
- Mainnet support or real-value custody.

The displayed balances and token activity are testnet-only and have no cash value. Displaying a public receive address does not mean deposits are monitored or recoverable through FundB. Do not send real assets to this staging wallet.

## Release gates

Before enabling transactions or real funds: complete supported physical-device tests; review Trust Wallet Core provenance, version pinning, licensing and ABI coverage; complete a threat-model and recovery UX review; implement and test deposit monitoring, confirmations, reorg handling and transaction lifecycle; obtain an independent wallet/cryptography security review; and approve legal, compliance, incident-response and release procedures.

No mainnet or real-value transaction feature may be enabled until all release gates are approved. The December 2028 target does not override these gates. A successful APK build or CI check is not an audit.
