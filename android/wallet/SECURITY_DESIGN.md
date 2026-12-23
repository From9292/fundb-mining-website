# FundB Android wallet security boundary

Status: **native BNB Smart Chain testnet wallet with password-gated plain tBNB send, receive, read-only balances and bounded activity. Testnet-only; not independently audited or approved for real funds.** This document records implementation boundaries, not an independent audit or approval for real funds.

## Current staging implementation

The wallet is a native Android Activity separate from the FundB PWA WebView. The WebView has no JavaScript-to-native bridge and receives no recovery phrase, private key, Keystore handle, or signing capability. The native wallet can perform a separate read-only Turnkey service authentication using the short-lived Appwrite JWT handed off in one-use process memory. The staging Worker validates that JWT with Appwrite before calling Turnkey whoami; it does not receive a wallet address or key material.

Implemented in the current staging source:
- BIP-39 12-word wallet creation and recovery-phrase validation/import using the pinned Trust Wallet Core dependency when its package credential is available.
- EVM-compatible public address derivation for BNB Smart Chain.
- New wallet recovery phrase storage encrypted with AES-256-GCM using a 256-bit key derived locally from the user's wallet password with PBKDF2-HMAC-SHA256 (600,000 iterations), a fresh random salt and IV, authenticated additional data, and an AtomicFile-backed envelope under noBackupFilesDir. The password is never stored or transmitted; a minimum 12-character password is required.
- A password gate on every wallet opening, a manual Lock wallet now control, and automatic relocking when the wallet Activity leaves the foreground. Password fields support show/hide; password derivation and decryption run off the UI thread.
- Optional Android 11+ biometric or secure device-credential unlock using a separate Android Keystore AES-256-GCM key that requires per-operation user authentication. The encrypted biometric envelope is an additional copy only; the original password-derived vault remains intact as the fallback and recovery path. Disabling biometric unlock deletes only the biometric envelope and its Keystore key.
- Safe first-unlock migration from the earlier Android-Keystore-only preview vault: the new password-encrypted envelope is written successfully before the legacy encrypted copy and Keystore key are removed.
- Recovery-based password reset that verifies the supplied recovery phrase derives the exact public address saved for this wallet before replacing the password-encrypted envelope. The address metadata contains only the public address, not a secret.
- Private phrase display during creation with screenshot/recents protection and explicit backup acknowledgement; phrase input/display widgets are cleared when dialogs close. Immutable JVM strings cannot be reliably zeroed.
- Public receive address display and manual copy, plus a QR code for the public address only.
- Native-only BSC testnet signing foundation: the encrypted vault can be re-unlocked, the stored wallet identity is checked against the reviewed sender, and Trust Wallet Core can sign a plain native tBNB transfer in isolated code. A read-only transaction preview can obtain nonce, gas price, estimated gas and balance. No transaction broadcast or receipt tracking is implemented. The end-user Send control remains disabled because FundB's required gas sponsor/relayer is not implemented or verified; a direct EOA transfer would charge gas to the user.\n- Native read-only Turnkey service verification, authenticated by the existing short-lived Appwrite session JWT; no wallet address, recovery phrase, private key or password is sent.
- Read-only tBNB balance lookup on BNB Smart Chain Testnet (chain ID 97).
- Read-only FUNDB balance lookup for contract `0x6903a593920f9aa15d0673048a4d4eb40c5eE827`, requiring deployed bytecode and 18 decimals before displaying the result.
- Bounded recent FUNDB ERC-20 Transfer event lookup on BNB Smart Chain Testnet, verifying chain ID, contract bytecode and 18 decimals; only logs with at least 12 confirmations are displayed, within the latest 2,000 blocks and up to 20 results.
- Fail-closed handling when an existing encrypted wallet cannot be unlocked: the app does not treat unreadable storage as an empty wallet or offer to overwrite it.

The selected FUNDB contract was checked against the BNB testnet RPC by a separate read-only verification script; the reported metadata was FundB / FUNDB / 18 decimals. This is not a token audit or proof of ownership.

## Explicitly not implemented

- Complete deposit monitoring, native tBNB transaction history, full historical indexing, persistent confirmation tracking, or reorg handling. The recent FUNDB event view is not a complete wallet history or an automatic deposit monitor.
- Sponsored native tBNB broadcast, FUNDB ERC-20 transfers, swap, bridge, staking, Buy, and mining withdrawals.
- Multi-wallet identity storage/switching, a separate FundB PIN, swap, bridge, staking, Buy, and wallet/mining withdrawal.
- Server-side custody or synchronization of wallet secrets. Appwrite synchronization is limited to public wallet-link metadata.
- Biometric unlock on Android 10 and older; those devices continue to use the wallet password. A configurable inactivity timeout (the current automatic lock occurs when the Activity leaves the foreground).
- Mainnet support or real-value custody.

Do not send real assets to a staging wallet. The balances shown are testnet-only and have no cash value. The local signing foundation is testnet-only and is not exposed as an active Send action. Displaying a public receive address does not mean deposits are continuously monitored or recoverable through FundB. Never send real assets to a staging wallet.

## Secret-handling requirements

- Recovery material stays in native Android memory and encrypted local storage only.
- Never transmit it to the WebView, Appwrite, analytics, logs, crash reports, Git, or any server.
- Never automatically copy the phrase to the clipboard.
- The user is responsible for an offline backup; FundB cannot recover a lost phrase.
- Legacy preview vaults use a device-local Android Keystore key during migration. The current v2 wallet secret is protected by a password-derived encryption key; cross-device recovery still requires the user's recovery phrase and a new local password.
- Plaintext byte arrays are zeroed after use where possible. Java/Kotlin immutable strings cannot be reliably zeroed; minimize their lifetime and never log them.
- Screenshot blocking reduces casual exposure but cannot protect against compromised/rooted devices, malicious accessibility services, overlays, or external cameras.
- An unreadable existing vault must fail closed. Never silently create a replacement wallet over it.

## Required before enabling transactions or real funds

1. Complete and review a threat model covering rooted devices, overlays, malicious accessibility services, clipboard leakage, phishing, deep links, compromised RPC endpoints, chain-ID confusion, replay, and dependency compromise.
2. Verify Trust Wallet Core package provenance, pinned version, ABI coverage, software bill of materials, and release licensing.
3. Independently review the Android 11+ biometric/device-credential Keystore integration, verify hardware-backed Keystore availability, and test lockout, key invalidation, device-credential fallback and unsupported-device behavior on physical devices.
4. Independently verify production RPC providers, chain IDs, and token contract configuration.
5. Implement deposit monitoring, confirmations, transaction history, and reorg handling.
6. Implement recipient validation, transaction simulation, gas/fee estimation and disclosure, chain re-check, native on-device signing, broadcast, and receipt verification.
7. Test transaction mutation, replay, duplicate submission, cancellation, timeout, and network failure.
8. Keep mining withdrawals separate and server-authoritative; preserve the existing Appwrite ledger and seven-day eligibility rules.
9. Obtain an independent review by a wallet/cryptography specialist and resolve critical/high findings. Complete physical-device testing, reproducible release builds, incident response, and recovery UX review.

## Release gate

No mainnet or real-value transaction feature may be enabled until every gate above is approved and tested. Passing CI or building an APK is not an audit. The PWA wallet page must not imply browser-based signing, deposits, or transfers are available.
