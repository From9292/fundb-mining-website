# FundB Android wallet security boundary

Status: **limited native testnet wallet onboarding enabled on staging; no live transaction service**. This document is a security boundary, not an independent audit or approval for real funds.

## Current implementation

The Android app keeps the wallet operations in native Kotlin, separate from the FundB PWA WebView. The WebView has no JavaScript-to-native bridge and never receives recovery phrases, private keys, or signing capability.

The staging native wallet currently supports:
- BIP-39 12-word wallet creation using Trust Wallet Core.
- BIP-39 recovery phrase validation and local restore.
- Ethereum-compatible address derivation for BNB Smart Chain (same EVM account format; chain ID 97 is shown as the test network).
- AES-256-GCM encryption of the recovery phrase using a non-exportable Android Keystore key.
- A private recovery phrase display with Android screenshot/recents protection and an explicit user backup acknowledgement.
- Display and manual copying of the public receive address.

These functions are staging-only and must pass the new Android emulator tests before being treated as verified. The encrypted vault's earlier synthetic-byte tests passed; those tests alone did not validate a wallet.

## Explicitly not implemented

- Live RPC balance lookup or FUNDB token balance display.
- Deposit detection, confirmation tracking, or token contract verification.
- Live wallet transaction history.
- Transaction construction, fee estimation, native signing, or broadcast.
- Send, swap, bridge, staking, or withdrawal.
- Mainnet use or custody of real funds.

Do not send funds to the staging address until a later release has verified chain configuration, token contract, RPC provider, deposit monitoring, and recovery/device security. No market price or cash value is represented.

## Secret-handling requirements

- Recovery material must remain in native Android memory and encrypted local storage only.
- Never transmit it to the WebView, Appwrite, analytics, logs, crash reports, or any server.
- Never automatically copy the phrase to the clipboard.
- The user is solely responsible for offline backup; FundB cannot recover a lost phrase.
- The current Android Keystore key is device-local and does not provide cross-device recovery.
- Plaintext byte arrays are zeroed after use where possible. Java/Kotlin immutable strings cannot be reliably zeroed; minimize their lifetime and never log them.
- Android screenshot blocking reduces casual exposure but does not protect against a compromised/rooted device or malicious accessibility/overlay software.

## Required before enabling transactions or real funds

1. Add a documented threat model covering rooted devices, overlays, malicious accessibility services, clipboard leakage, phishing, malicious deep links, compromised RPC endpoints, chain-ID confusion, replay, and dependency compromise.
2. Verify Trust Wallet Core package provenance, pinned version, native ABI coverage, software bill of materials, and release licensing.
3. Add device-authentication policy and assess hardware-backed Keystore availability on supported devices.
4. Select and independently verify BSC testnet/mainnet RPC providers and chain IDs.
5. Verify the exact FUNDB token contract and decimals from authoritative project records before displaying token balances or accepting deposits.
6. Add deposit monitoring, confirmations, transaction history and reorg handling.
7. Implement recipient validation, transaction simulation, gas estimation, fee disclosure, chain re-check, native signing and receipt verification.
8. Keep mining withdrawals separate and server-authoritative; preserve the existing Appwrite ledger and seven-day eligibility rules.
9. Obtain an independent review by a wallet/cryptography specialist. A specialist wallet/cryptography review, complete device testing, reproducible builds, incident response and recovery UX review are mandatory.

## Release gate

No mainnet or real-value transaction feature may be enabled until all of the above gates are approved and tested. Passing CI is not an audit. The PWA wallet section must continue to state that browser-based deposits/transfers are unavailable until a separately reviewed public interface exists.
