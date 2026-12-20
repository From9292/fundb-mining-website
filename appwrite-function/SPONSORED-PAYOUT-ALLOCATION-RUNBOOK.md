# FundB sponsored payout allocation and funding runbook

Status: **NOT APPROVED FOR FUNDING OR PAYOUT ENABLEMENT**. This is a staging-only operational plan. It does not deploy a worker, change Appwrite, move tokens, or authorize a transaction.

## Approved testnet identity

- Network: BNB Smart Chain Testnet
- Chain ID: 97
- Token contract: `0x6903A593920F9aA15D0673048A4D4eb40c5eE827`
- Token decimals: 18
- SafePal allocation address supplied by the project owner: `0xD4B30732782754F64E52deF847586cffDfB7F115`
- Existing Rabby total-supply wallet remains separate and must never be used as an automated signer.

## Wallet roles — do not conflate them

The SafePal address is recorded as the **proposed allocation reserve address**. It is not yet verified as the server-side payout signer.

A payout signer is the address that submits the BEP-20 transfer transaction and therefore must hold both:
1. enough FUNDB to cover the approved transfer; and
2. enough tBNB to pay BNB Smart Chain Testnet transaction fees while preserving the configured gas reserve.

The backend signer key must be held by an approved managed signing service / HSM / KMS. Never put a seed phrase or private key in this repository, GitHub Actions secrets, browser code, Appwrite non-secret variables, logs, or chat. Do not export a SafePal key or fund the SafePal address merely to make a backend signer work. First decide and document whether SafePal is a reserve-only wallet or whether an independently reviewed managed-signing design can use it safely.

If SafePal is reserve-only, the architecture must specify how the payout signer receives a limited allocation without violating the project rule that the project owner and users are not charged gas. Do not invent an owner-paid manual top-up flow.

## FUNDB allocation sizing

The current FundB withdrawal policy is:
- Minimum withdrawal: 21 tFUNDB
- Maximum withdrawal: 105 tFUNDB per user per 168-hour weekly interval
- Token unit: 18 decimals
- No gas deduction from user rewards; sponsor pays gas.

Use these capacity calculations only after the signer and worker have passed the testnet checks:

| Planned capacity | FUNDB reserve target |
|---|---:|
| One minimum-value end-to-end test | 21 FUNDB |
| One user's full weekly maximum | 105 FUNDB |
| Two users at weekly maximum | 210 FUNDB |
| Five users at weekly maximum | 525 FUNDB |
| N users at weekly maximum | 105 × N FUNDB |

These are token-liquidity targets, not a request to transfer funds now. A controlled first test should use a separate low-balance signer and a single 21 FUNDB transfer to a test recipient, not a public user's live withdrawal. The SafePal reserve amount and signer hot-wallet amount must be approved separately.

## tBNB gas reserve sizing

Do not choose a fixed tBNB amount by guesswork. Measure the actual transfer using the selected BSC Testnet RPC and calculate:

`estimatedGasWei = gasLimit × maxFeePerGas`

`requiredTbnbWei = (plannedTransfers × estimatedGasWei × safetyMultiplier) + minimumReserveWei`

The worker must refuse to broadcast if the projected fee would breach the protected reserve. The configured reserve must be tested against actual RPC fee data, not copied from an example. Users and the project owner must not be charged; gas comes from the designated project sponsor.

Official BNB Chain documentation lists the BSC Testnet as chain ID 97 and the tBNB faucet. Faucet limits and availability can change; use the official faucet or official support channel and verify the resulting transaction on the testnet explorer.

## Funding gates — all must pass before any transfer

1. The SafePal address is rechecked on BscScan Testnet; confirm chain ID 97 and the exact address.
2. The SafePal wallet's role (reserve-only or managed signer) is formally decided.
3. A separate, limited-balance sponsor signer is identified if SafePal is reserve-only.
4. The signer is held by a managed signing service / HSM / KMS; no raw key is stored in source or exposed to the client.
5. The payout worker has a durable idempotent outbox, exclusive request lease, nonce/restart recovery, bounded retries, receipt confirmations, reorg handling, and safe refund settlement.
6. The worker verifies the exact chain, token contract, sender, recipient, amount, transfer event, and confirmation depth.
7. Global allocation, daily/weekly limits, reserved balance, and automatic pause behavior are tested.
8. Sponsor tBNB and FUNDB balances are read from chain and compared against the approved limits.
9. CI passes all signer, settlement, concurrency, duplicate-delivery, timeout, dropped-transaction, revert, reorg, and low-reserve tests.
10. A single 21 FUNDB test transfer succeeds on BSC Testnet and is independently verified on BscScan Testnet.
11. The Appwrite withdrawal feature flag remains disabled until a separately reviewed deployment and end-to-end verification are complete.

## Current state

- No funding transaction has been made.
- No private key or recovery phrase has been requested.
- No Appwrite database rows, balances, schema, treasury settings, or production code have been changed.
- The server-side withdrawal request guard must remain fail-closed.
- This runbook and the accompanying tests are staging code only; they do not mean payouts are ready.
