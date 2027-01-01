# FundB Android wallet security boundary

Status: **native BNB Smart Chain testnet wallet with password-gated self-custody, optional six-digit PIN, up to five isolated local wallet profiles, read-only balances/history and NodeReal MegaFuel EOA sponsored Send with durable local send records. It remains conditional on exact wallet sponsorship eligibility and physical-device verification. Testnet-only; not independently audited or approved for real funds.** This document records implementation boundaries, not an independent audit or approval for real funds.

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
- Native-only BSC testnet signing foundation and sponsored EOA transfer flow: `MegaFuelPaymasterRpc` checks the BSC Testnet endpoint and live `pm_isSponsorable` result, obtains the pending nonce from MegaFuel, checks the amount/token balance and bounded gas estimate, then `WalletKeyManager` re-unlocks the existing password vault and verifies the derived sender identity before Trust Wallet Core signs a zero-gas-price EIP-155 legacy transaction locally. The signed bytes are sent only to NodeReal MegaFuel using the documented wallet User-Agent. The Send action is available only while unlocked, and signing requires a fresh eligibility check plus explicit on-device confirmation. If sponsorship is denied or unavailable, nothing is signed/submitted and there is no user-paid gas fallback. Native tBNB and the existing FUNDB testnet ERC-20 transfer are supported in source. A matching active/funded FundB policy and physical-device test are still unverified; the receipt check is bounded, not durable.
- Native read-only Turnkey service verification, authenticated by the existing short-lived Appwrite session JWT; no wallet address, recovery phrase, private key or password is sent.
- Read-only tBNB balance lookup on BNB Smart Chain Testnet (chain ID 97).
- Read-only FUNDB balance lookup for contract `0x6903a593920f9aa15d0673048a4d4eb40c5eE827`, requiring deployed bytecode and 18 decimals before displaying the result.
- Bounded, paginated recent FUNDB ERC-20 Transfer event lookup on BNB Smart Chain Testnet, verifying chain ID, contract bytecode and 18 decimals; only logs with at least 12 confirmations are displayed, in 2,000-block pages. Previously loaded FUNDB pages can be restored from a local per-address history snapshot.
- Bounded, paginated native tBNB history in 32-block pages, verifying transaction receipts and requiring 12 confirmations. Loaded pages and the older-page cursor are stored in address-scoped atomic snapshots.
- Submitted sponsored-send hashes and PENDING/CONFIRMED/REVERTED status are stored locally without storing raw signed transactions, signatures, wallet passwords or seed material. Users can manually recheck a pending record against a chain-97 receipt with 12 confirmations.
- Bounded, paginated native tBNB transaction history on BNB Smart Chain Testnet, scanning 32-block pages, checking transaction receipts and requiring 12 confirmations. This history is not a continuous deposit monitor or a complete lifetime index.
- Fail-closed handling when an existing encrypted wallet cannot be unlocked: the app does not treat unreadable storage as an empty wallet or offer to overwrite it.
- Separate six-digit FundB PIN setup and app-unlock gate. An HMAC-SHA256 verifier is protected by a non-exportable Android Keystore HMAC key; five incorrect attempts trigger an exponential temporary lockout. PIN unlocks the wallet view only and does not replace wallet-password re-authentication for signing.
- Up to five named local wallet profiles are supported. Each profile has a separate password-vault file, public-address metadata, biometric envelope/Keystore alias and PIN verifier/Keystore alias. The original primary profile filenames, AAD and signing identity remain unchanged. Encrypted backups are portable between profiles.

The selected FUNDB contract was checked against the BNB testnet RPC by a separate read-only verification script; the reported metadata was FundB / FUNDB / 18 decimals. This is not a token audit or proof of ownership.

## Explicitly not implemented

- Continuous background deposit monitoring/automatic crediting, complete lifetime indexing, full reconciliation and chain reorg/replacement handling. The current read-only history is bounded and user-refreshable, not an automatic deposit monitor.
- Exact live MegaFuel eligibility for each user's wallet and physical-device sponsored-send validation remain outstanding. Durable local submission hashes and PENDING/CONFIRMED/REVERTED records exist, but automatic background monitoring, retry/replacement and reorg handling remain unavailable.
- Swap, bridge, staking, Buy and mining withdrawals remain unavailable.
- Server-side custody or synchronization of wallet secrets. Appwrite synchronization is limited to public wallet-link metadata.
- Biometric unlock on Android 10 and older; those devices continue to use the wallet password or the configured six-digit PIN for the view gate. The inactivity timer applies while the wallet Activity is foregrounded, and leaving the Activity locks immediately.
- Mainnet support or real-value custody.

Do not send real assets to a staging wallet. The balances shown are testnet-only and have no cash value. Send can proceed only when the live MegaFuel policy approves the exact transaction and the user confirms it locally; the policy has not yet been independently verified as active or funded. Displaying a public receive address does not mean deposits are continuously monitored or recoverable through FundB. Never send real assets to a staging wallet.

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
6. Verify the exact FundB MegaFuel Testnet policy is active, correctly whitelisted, funded and approved for the intended public EOA flow; test eligibility denial and sponsor depletion before any signing.
7. Complete physical-device sponsored-send tests, durable transaction status/history, cancellation, timeout, duplicate-submit, nonce-race and network-failure handling; add persistent confirmation and reorg tracking.
8. Keep mining withdrawals separate and server-authoritative; preserve the existing Appwrite ledger and seven-day eligibility rules.
9. Obtain an independent review by a wallet/cryptography specialist and resolve critical/high findings. Complete physical-device testing, reproducible release builds, incident response, and recovery UX review.

## Release gate

No mainnet or real-value transaction feature may be enabled until every gate above is approved and tested. Passing CI or building an APK is not an audit. The PWA wallet page must not imply browser-based signing, deposits, or transfers are available.

## Gas sponsorship compatibility gate

FundB's native wallet is a self-custody EOA. NodeReal MegaFuel documents a BNB Chain paymaster flow specifically for EOA wallets; ERC-4337 smart accounts and EIP-7702 delegation are not required for this integration. The staging code uses the BSC Testnet public MegaFuel endpoint, checks `pm_isSponsorable`, obtains the pending nonce from MegaFuel, signs a zero-gas-price legacy EIP-155 transaction locally, and submits the signed transaction through `eth_sendRawTransaction` to MegaFuel. The app never sends a recovery phrase, private key, or raw signing secret to NodeReal, Turnkey, Appwrite, Cloudflare or the website.

The MegaFuel endpoint can only sponsor transactions matched by an active policy with sufficient remaining funds and matching chain, sender/recipient, contract-method and spending rules. The FundB policy has not yet been verified live or funded. A green CI result for source tests is not evidence that a real policy is active or that a particular wallet is eligible.

For the public policy intended to sponsor FundB token transfers:
- Use BNB Smart Chain Testnet (chain ID 97) only.
- Use the existing FUNDB testnet contract `0x6903A593920F9aA15D0673048A4D4eb40c5eE827` as the **To account** whitelist entry.
- Use contract method selector `0xa9059cbb` for the ERC-20 transfer method.
- Do not whitelist the SafePal allocation wallet as the only **Sender** unless that wallet is actually the transaction sender. That would exclude ordinary user EOAs.
- Leave the token receiver whitelist empty only if the policy owner deliberately permits any recipient; otherwise restrict recipients and ensure the application tests use an allowed recipient.
- A public policy needs a matching whitelist and must have a positive remaining balance. Native tBNB transfers to arbitrary destinations may not match a public policy unless the sender or destination is whitelisted; FundB must not claim they are sponsorable unless the live check returns true.
- Never fund the policy or move BNB/FUNDB without the owner's explicit approval.

Before broad activation:
- Confirm the dashboard policy is public and matches the app's public MegaFuel endpoint; private policies require the private-policy endpoint/header and are not interchangeable.
- Verify exact policy network, start/end dates, allowed sender/to-account/receiver/method lists, per-account and aggregate spending limits, activation state and remaining balance.
- Test with a disposable testnet wallet and small testnet amounts only after the owner explicitly approves the test. Do not use the Rabby supply wallet or treat the allocation wallet as an end-user wallet.
- Keep the app fail-closed on policy denial, missing balance, nonce mismatch, endpoint errors, timeouts, chain mismatch or duplicate submission. No user-paid gas fallback is permitted.
- Track accepted transactions through a durable pending/confirmed/failed lifecycle with receipt and reorg handling before broad use.

The existing Turnkey staging Worker remains read-only identity verification; it is not part of this EOA gas-sponsorship path. Do not add a Turnkey custody migration, EIP-7702 delegation, ERC-4337 account, Appwrite function, or new database as a workaround.