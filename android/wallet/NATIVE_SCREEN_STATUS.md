# Native wallet screen status

Status: **staging testnet wallet onboarding and read-only wallet views are implemented; device verification remains pending. This is not a production wallet.**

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

- Android preview APK build and upload: passed on staging.
- Static wallet security smoke checks: passed.
- GitHub code checks: passed.
- Android emulator instrumentation tests for encrypted vault, wallet restore/import, address derivation, QR encoding, and balance formatting: **running / not yet confirmed passed**.
- Physical-device testing and independent wallet security review: not completed.

## Not implemented — do not represent these as available

- Complete deposit monitoring, native tBNB transaction history, full historical indexing, persistent confirmation tracking, or reorg handling.
- Transaction construction, fee estimation, on-device signing, broadcast, or receipt tracking.
- Send, swap, bridge, staking, or wallet withdrawal.
- Automated Appwrite wallet synchronization or server-side custody.
- Biometric/app-lock authentication policy.
- Mainnet support or real-value custody.

The displayed balances and token activity are testnet-only and have no cash value. Displaying a public receive address does not mean deposits are monitored or recoverable through FundB. Do not send real assets to this staging wallet.

## Release gates

Before enabling transactions or real funds: complete emulator and supported physical-device tests; review Trust Wallet Core provenance, version pinning, licensing and ABI coverage; complete a threat-model and recovery UX review; implement and test deposit monitoring, confirmations, reorg handling and transaction lifecycle; obtain an independent wallet/cryptography security review; and approve legal, compliance, incident-response and release procedures.

No mainnet or real-value transaction feature may be enabled until all release gates are approved. A successful APK build or CI check is not an audit.
