# FundB sponsored payout allocation and funding runbook

Status: **NOT APPROVED FOR FUNDING OR PAYOUT ENABLEMENT**. This is a staging-only operational plan. It does not deploy a worker, change Appwrite, move tokens, or authorize a transaction.

## Approved testnet identity

- Network: BNB Smart Chain Testnet
- Chain ID: 97
- Token contract: `0x6903A593920F9aA15D0673048A4D4eb40c5eE827`
- Token decimals: 18
- SafePal allocation address supplied by the project owner: `0xD4B30732782754F64E52deF847586cffDfB7F115`
- Existing Rabby total-supply wallet remains separate and must never be used as an automated signer.

## Recommended signer architecture

**Preferred candidate: Turnkey managed signer / Transaction Management, subject to account setup and a testnet proof-of-concept.**

Turnkey's current documentation lists BNB Chain Testnet support for EVM transaction management and describes secure signing, nonce and fee management, broadcast, inclusion monitoring, and optional gas sponsorship. FundB should initially use Turnkey as the **managed key custodian and transaction signer**, while the dedicated FundB payout signer address itself holds a limited tBNB gas reserve. Set the transaction's sponsor option to false for this initial architecture so the sender wallet pays gas from its own tBNB balance. This avoids silently depending on a separate Turnkey-billed sponsorship product.

Turnkey's optional gas sponsorship is a separate paid feature, with eligibility depending on the account plan and dashboard activation. Do not enable it, assume it is free, or treat it as the FundB treasury without explicit budget approval. If later considered, compare its monthly/pass-through billing and supported BSC Testnet entitlement before changing the architecture.

Official references:
- Turnkey Transaction Management: https://www.turnkey.com/transaction-management
- Turnkey EVM network support and gas sponsorship: https://docs.turnkey.com/features/networks/ethereum

**Fallback:** OpenZeppelin Relayer v1.10.x, self-hosted behind private backend infrastructure, configured with a Turnkey signer. It supports custom EVM networks and Turnkey-backed signing, but FundB would have to operate and secure the relayer service. Do not expose its API publicly. It is not a hosted replacement for a managed Turnkey account.

Official references:
- OpenZeppelin Relayer stable EVM guide: https://docs.openzeppelin.com/relayer/1.10.x/evm
- OpenZeppelin signer configuration: https://docs.openzeppelin.com/relayer/configuration/signers

Do not integrate either provider into the live Appwrite function until the Turnkey account, BSC Testnet transaction flow, API permissions, billing, key recovery, and operational limits have been tested and reviewed. The current repository does not contain a configured Turnkey account or credentials.

## Wallet roles — do not conflate them

The SafePal address is recorded as the **proposed allocation reserve address**. It is not yet verified as the server-side payout signer.

A payout signer is the address that submits the BEP-20 transfer transaction and therefore must hold both:
1. enough FUNDB to cover the approved transfer; and
2. enough tBNB to pay BNB Smart Chain Testnet transaction fees while preserving the configured gas reserve.

The backend signer key must be held by Turnkey or another approved managed signing service / HSM / KMS. Never put a seed phrase or private key in this repository, GitHub Actions secrets, browser code, Appwrite non-secret variables, logs, or chat. Do not export a SafePal key or fund the SafePal address merely to make a backend signer work. Keep SafePal as reserve-only unless a separate security review explicitly approves another role.

If SafePal is reserve-only, the architecture must specify a controlled, auditable way to allocate FUNDB to the managed payout signer. No transfer or top-up path is approved yet. Do not invent an owner-paid manual top-up flow or charge users gas.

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

These are token-liquidity targets, not a request to transfer funds now. A controlled first test should use a separate low-balance signer and a single 21 FUNDB transfer to a test recipient, not a public user's live withdrawal. The SafePal reserve amount and signer hot-wallet amount must be approved separately. **Do not transfer 105 FUNDB yet.**

## tBNB gas reserve sizing

Do not choose a fixed tBNB amount by guesswork. Measure the actual transfer using the selected BSC Testnet RPC and calculate:

`estimatedGasWei = gasLimit × maxFeePerGas`

`requiredTbnbWei = (plannedTransfers × estimatedGasWei × safetyMultiplier) + minimumReserveWei`

The worker must refuse to broadcast if the projected fee would breach the protected reserve. The configured reserve must be tested against actual RPC fee data, not copied from an example. Users must never be charged or asked to provide tBNB. Gas must be paid by the designated FundB sponsor signer, using its own tBNB balance.

Official BNB Chain documentation lists the BSC Testnet as chain ID 97 and the tBNB faucet. Faucet limits and availability can change; use the official faucet or official support channel and verify the resulting transaction on the testnet explorer.

## Funding gates — all must pass before any transfer

1. The SafePal address is rechecked on BscScan Testnet; confirm chain ID 97 and the exact address.
2. Turnkey account and BSC Testnet chain-97 support are confirmed on the actual account, including API access, plan limits, billing, and transaction-management entitlement.
3. A dedicated managed payout signer is created; its public address is recorded and independently verified. Never disclose its private key or recovery material.
4. The signer policy restricts signing to chain ID 97, the approved FUNDB contract, the ERC-20 transfer selector, approved recipients/amount ceilings, and a daily/weekly spend cap. No mint, owner, approval, arbitrary contract-call, or unlimited transfer authority.
5. The managed payout signer receives only the approved limited FUNDB balance and enough tBNB for the measured gas reserve. SafePal remains the separate reserve unless explicitly re-reviewed.
6. The payout worker has a durable idempotent outbox, exclusive request lease, nonce/restart recovery, bounded retries, receipt confirmations, reorg handling, and safe refund settlement.
7. The worker verifies the exact chain, token contract, sender, recipient, amount, transfer event, and confirmation depth.
8. Global allocation, daily/weekly limits, reserved balance, and automatic pause behavior are tested.
9. CI passes all signer, settlement, concurrency, duplicate-delivery, timeout, dropped-transaction, revert, reorg, and low-reserve tests.
10. A single 21 FUNDB test transfer succeeds on BSC Testnet and is independently verified on BscScan Testnet.
11. The Appwrite withdrawal feature flag remains disabled until a separately reviewed deployment and end-to-end verification are complete.

## Current state

- No funding transaction has been made.
- No private key or recovery phrase has been requested.
- No Turnkey account or API credential has been configured in the repository.
- No Appwrite database rows, balances, schema, treasury settings, or production code have been changed.
- The server-side withdrawal request guard must remain fail-closed.
- This runbook and the accompanying tests are staging code only; they do not mean payouts are ready.
