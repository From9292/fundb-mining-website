# FundB secure withdrawal staging migration

This document describes the schema required by the isolated `fundb-secure-mining-staging` code. It is not an automatic migration and has not been applied to Appwrite.

## Safety boundary

- The selected token is exactly `0x6903A593920F9aA15D0673048A4D4eb40c5eE827` on BNB Smart Chain Testnet (chain ID 97).
- Do not deploy another token, mint tokens, move the main holder's supply, or use the main holder as an automated signer.
- The existing Appwrite database is shared with the production function. Schema changes are not branch-isolated. Do not apply these changes until a separate maintenance window and rollback/export plan are approved.
- The code checks for required columns and fails closed when they are absent.
- No payout signer, private key, or transaction-submission path is included in this staging change.

## Existing table changes required

### `withdrawal_requests`

Preserve every existing row and field. Increase the existing `status` string size from 20 to at least 32 characters. Add these fields as optional initially so existing rows remain valid:

| Field | Type | Size / purpose |
|---|---|---|
| `amountRaw` | string | 78; exact 18-decimal token integer |
| `idempotencyKeyHash` | string | 64; SHA-256 digest, never store the raw key |
| `updatedAt` | datetime | status transition timestamp |
| `reservedAt` | datetime | internal ledger reservation timestamp |
| `attemptCount` | integer | retry counter, minimum 0 |
| `failureCode` | string | 80; safe machine-readable failure reason |
| `confirmedAt` | datetime | set only after verified chain confirmation |
| `chainId` | integer | must be 97 for this staging contract |
| `tokenContract` | string | must equal the selected contract address |

Keep `bscTestnetTxHash` optional. The status values are `PENDING`, `PENDING_SPONSOR_FUNDS`, `PROCESSING`, `CONFIRMED`, `FAILED`, and `CANCELLED`.

The staging API uses a deterministic row ID derived from the authenticated user and idempotency key. A retry with the same key and same immutable payload returns the original request. Reusing the key for a different payload is rejected.

### `fundBusers_ledger`

No schema change is required by the initial request API. The existing `testnetBalance` is a double and currently supports two-decimal mining balances. Accordingly, the staging request API rejects amounts requiring more than two decimal places and uses integer 18-decimal units internally for token amount validation. A future ledger migration should move reward accounting to exact integer strings before allowing fractional rewards beyond two decimal places.

## Global payout control table — later stage, not created

Before a payout worker can process requests, create one new table in the existing database named `fundb_payout_control`, with row-level security enabled and no public permissions. It must contain a single administrator-seeded control row; the initial allocation must be zero and payouts paused.

Required fields:

- `singletonKey` string 64, unique index; fixed row key `fundb-payout-control-v1`
- `chainId` integer; 97
- `tokenContract` string 42; selected contract only
- `payoutWalletAddress` string 42
- `allocatedTokenRaw`, `reservedTokenRaw`, `dailyLimitRaw`, `dailySpentRaw`, `weeklyLimitRaw`, `weeklySpentRaw`: string 78
- `minimumGasReserveWei`, `lastObservedGasWei`: string 80
- `paused` boolean; initially true
- `pauseReason` string 160
- `lastReconciledAt` datetime, optional

The configured token allocation and spending limits must be set by an administrator after independently verifying the payout wallet's on-chain token balance. The allocation must never be inferred from total supply or the main holder's balance.

## Initial API behavior

The authenticated `withdrawalRequest` action:
1. validates the user's destination, idempotency key, seven-day main-mining streak, weekly cooldown, 21 minimum, 105 maximum, and available internal balance;
2. rejects another active pending request;
3. atomically updates the user's available internal ledger balance, creates the pending request, and writes an audit event in one Appwrite TablesDB transaction;
4. uses Appwrite transaction conflict detection to reject stale concurrent updates;
5. does not submit a blockchain transaction.

A failed or cancelled request must be refunded exactly once in a separate atomic settlement operation. The internal `withdrawal-settlement.js` helper supports atomic confirmed settlement, verified failure refunds, and pre-submission cancellation refunds. It is not exposed as a client action and is not yet connected to an automated payout worker.

## Remaining payout-worker prerequisites

Do not enable automatic payouts until all of the following exist and pass review:

- A dedicated payout wallet with a limited FUNDB allocation, separate from the 10-billion-token holder.
- A funded BNB gas reserve and configured minimum gas threshold.
- A secure external signer (HSM/KMS or managed relayer) with narrowly scoped signing access. Never place private keys in GitHub, Appwrite non-secret variables, frontend code, or browser storage.
- A worker with a single-claim queue protocol, transaction-hash persistence before confirmation polling, the read-only receipt verifier in `payout-sponsor.js`, confirmation depth, reorg reconciliation, and invocation of the internal idempotent settlement helper.
- Atomic global reserve, daily cap, and weekly cap accounting.
- A reconciliation job that checks actual token and native balances on chain and automatically pauses when the configured reserve or gas floor is breached.
- Regression tests for simultaneous requests, duplicate worker delivery, RPC timeout, replaced/dropped transactions, reverted receipts, reorgs, sponsor depletion, and recovery.

When the sponsor has zero gas, eligible requests remain `PENDING_SPONSOR_FUNDS`; no transfer is attempted and no user is asked to pay gas.
