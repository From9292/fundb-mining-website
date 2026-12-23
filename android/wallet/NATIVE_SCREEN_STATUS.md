# Native wallet screen status

Status: **staging native wallet, read-only views, and a fail-closed NodeReal MegaFuel EOA sponsored-send path are implemented in source. Live FundB policy eligibility and physical-device verification are not yet confirmed. This is not a production wallet.**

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
- NodeReal MegaFuel EOA sponsorship flow for BNB Smart Chain Testnet (chain ID 97): check `pm_isSponsorable`, fetch the pending nonce from MegaFuel, locally sign a zero-gas-price legacy transaction with the existing wallet, and submit only the signed transaction to MegaFuel. Supports native tBNB and the fixed FUNDB testnet ERC-20 contract. Requires explicit on-device confirmation and never falls back to user-paid gas.
- Send entry is available only while the wallet is unlocked; if no active matching sponsor policy approves the transaction, the flow stops before signing or submission. A duplicate in-flight send guard prevents concurrent submissions.

## Verification status

- Android preview APK build and upload: passed on staging (the available APK predates the latest sponsored-send UI wiring and must be rebuilt before installing).
- Static wallet security smoke checks: passed.
- GitHub code checks: passed on staging commit `f79babb77f8f01878df1da85c4bb4a754fcf141b`.
- Android emulator instrumentation: prior wallet suite passed; new sponsored-send UI and zero-gas RLP signing tests are queued for the latest source commit.
- Live NodeReal policy eligibility: **not yet verified for a real FundB wallet**. CI now checks the public BSC Testnet MegaFuel endpoint with a synthetic sender and representative FUNDB transfer; this is read-only and does not prove eligibility for a particular user address or prove the FundB policy is funded.
- Physical-device testing and independent wallet security review: not completed.

Passing emulator tests confirms the covered test cases only. It does not establish that the wallet is production-ready or audited.

## Not implemented — do not represent these as available

- Complete deposit monitoring, native tBNB transaction history, full historical indexing, persistent confirmation tracking, or reorg handling.
- Durable transaction history, long-lived pending-state tracking, retry/replacement handling, and chain reorganization handling. The current sponsored-send flow performs only a bounded receipt poll.
- Swap, bridge, staking, and mining withdrawal.
- Automated Appwrite wallet synchronization or server-side custody.
- Biometric/app-lock authentication policy.
- Mainnet support or real-value custody.

The displayed balances and token activity are testnet-only and have no cash value. Displaying a public receive address does not mean deposits are monitored or recoverable through FundB. Do not send real assets to this staging wallet.

## Release gates

Before enabling broader use or any real funds: verify and fund an approved BSC Testnet MegaFuel policy; test the full sponsored EOA flow on a physical device with a disposable test wallet; implement durable transaction lifecycle, deposit monitoring, confirmations and reorg handling; review Trust Wallet Core provenance, version pinning, licensing and ABI coverage; complete threat-model and recovery UX review; obtain an independent wallet/cryptography security review; and approve legal, compliance, incident-response and release procedures.

No mainnet or real-value transaction feature may be enabled until all release gates are approved. The December 2028 target does not override these gates. A successful APK build or CI check is not an audit.
