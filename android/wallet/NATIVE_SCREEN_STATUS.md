# Native wallet screen status

Status: **staging native wallet, read-only views, separate six-digit PIN, up to five isolated wallet profiles, and fail-closed NodeReal MegaFuel EOA sponsored Send for tBNB/tFUNDB are implemented in source. Sponsored-send hashes and local pending/confirmed/reverted states are persisted. Individual wallet sponsorship eligibility, physical-device testing and independent review remain outstanding. This is not a production wallet.**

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
- Bounded recent FUNDB Transfer event lookup with chain/contract metadata checks, confirmation threshold and address-scoped atomic local snapshots.
- Bounded native tBNB transaction history in 32-block pages, with receipt verification, 12-confirmation threshold and address-scoped atomic local snapshots.
- Fail-closed behavior when an existing encrypted wallet cannot be unlocked; no silent replacement wallet.
- Separate six-digit FundB PIN setup and app-unlock gate. An HMAC-SHA256 verifier is protected by a non-exportable Android Keystore HMAC key. Five failed attempts trigger an exponential temporary lockout; PIN inputs are cleared. PIN unlocks the wallet view only; signing still requires the wallet password.
- Up to five local wallet profiles with independent password-encrypted seed files, public-address metadata, biometric envelopes and PIN credentials. The original primary profile's storage names and cryptographic AAD are preserved; encrypted backups remain portable between profiles.
- NodeReal MegaFuel EOA sponsorship flow for BNB Smart Chain Testnet (chain ID 97): check `pm_isSponsorable`, fetch the pending nonce from MegaFuel, locally sign a zero-gas-price legacy transaction with the existing wallet, and submit only the signed transaction to MegaFuel. Supports native tBNB and the fixed FUNDB testnet ERC-20 contract. Requires explicit on-device confirmation and never falls back to user-paid gas. Submitted hashes and PENDING/CONFIRMED/REVERTED states are saved locally and can be rechecked against a 12-confirmation receipt.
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

- Continuous deposit monitoring/automatic crediting, full lifetime indexing, complete reconciliation and reorg/replacement handling.
- Automatic background pending-send monitoring, retry and replacement handling. Submitted transaction hashes and PENDING/CONFIRMED/REVERTED states are saved locally; users can manually recheck 12-confirmation receipts.
- Swap, bridge, staking, Buy, and mining withdrawal.
- Automated Appwrite wallet synchronization or server-side custody.
- Biometric unlock on Android 10 and older; those devices use the wallet password or configured six-digit PIN for the view gate.
- Mainnet support or real-value custody.

The displayed balances and token activity are testnet-only and have no cash value. Displaying a public receive address does not mean deposits are monitored or recoverable through FundB. Do not send real assets to this staging wallet.

## Release gates

Before enabling broader use or any real funds: verify and fund an approved BSC Testnet MegaFuel policy; test the full sponsored EOA flow on a physical device with a disposable test wallet; implement durable transaction lifecycle, deposit monitoring, confirmations and reorg handling; review Trust Wallet Core provenance, version pinning, licensing and ABI coverage; complete threat-model and recovery UX review; obtain an independent wallet/cryptography security review; and approve legal, compliance, incident-response and release procedures.

No mainnet or real-value transaction feature may be enabled until all release gates are approved. The December 2028 target does not override these gates. A successful APK build or CI check is not an audit.
