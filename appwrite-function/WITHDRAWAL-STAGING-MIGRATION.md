# FundB withdrawal safety and staging status

This document records the verified live Appwrite schema and the remaining work required before any BNB Smart Chain Testnet payout can be enabled.

## Protected configuration

- Database: `fundB_database` (shared with the existing FundB API; do not create another database).
- Token: `0x6903A593920F9aA15D0673048A4D4eb40c5eE827`.
- Chain: BNB Smart Chain Testnet, chain ID `97`.
- The previously supplied public address `0xeccfc01cbf7dcbfad98f87485361f70c8080e833` is associated with the existing Rabby/total-supply wallet context. It is **not approved or designated as a payout signer or treasury**.
- Proposed SafePal allocation reserve address: `0xD4B30732782754F64E52deF847586cffDfB7F115`. This is reserve-only unless separately reviewed and explicitly approved; it is not an automated signer.
- Preserve mining rows, claims, user balances, and production behavior.

## Live schema observed (read-only inspection)

### `withdrawal_requests`

The existing table already contains these relevant fields:

- `userId`, `destinationAddress`, `amount`, `status`, `bscTestnetTxHash`, `createdAt`
- `amountUnits` (exact 18-decimal integer string)
- `idempotencyKey` (SHA-256 digest; never store the raw client key)
- `chainId`, `tokenContract`
- `statusCode` (32-character extended lifecycle status)
- `updatedAt`, `failureCode`, `processingLeaseId`, `broadcastAt`, `confirmedAt`

The legacy `status` field is only 20 characters. Keep it synchronized with short states such as `PENDING`, `PROCESSING`, `CONFIRMED`, and `FAILED`; use `statusCode` for extended values such as `PENDING_SPONSOR_FUNDS`. Do not attempt to enlarge or replace the legacy column as part of this change.

Indexes observed: `user_status_idx`, unique `idempotencyKey`, and `user_status_code_idx`.

The API and settlement helpers in this branch are aligned to these actual column names. They do not require the obsolete `amountRaw`, `idempotencyKeyHash`, `reservedAt`, or `attemptCount` columns. The creation timestamp is the reservation timestamp for the existing atomic request transaction.

### `fundBusers_ledger`

Existing fields include `testnetBalance`, `consecutiveDays`, `lastWeeklyWithdrawalAt`, `balanceUnits`, `reservedWithdrawalUnits`, `activeWithdrawalRequestId`, and `balanceMigrationStatus`.

The live ledger is still a legacy double-based balance. The current request design must remain restricted to two-decimal ledger precision until an explicit, audited exact-unit migration is completed. Never infer an exact 18-decimal balance from a floating-point value.

### `mining_audit_log`

The existing audit table contains `userId`, `eventType`, `amount`, `txHash`, `timestamp`, `withdrawalRequestId`, `amountUnits`, and `eventDetails`. Settlement writes a deterministic audit row ID and records the withdrawal request ID.

### `fundb_withdrawal_treasury`

The single control row was observed with `featureEnabled=false` and all allocation, paid, and reserved counters at zero. Keep it disabled until the complete worker and sponsor configuration are independently verified. Do not seed or increase an allocation based on total token supply or the main holder's balance.

## Safety behavior in this branch

- Eligibility policy remains seven consecutive qualifying mining days, minimum 21 tFUNDB, maximum 105 tFUNDB, and a 168-hour interval between confirmed withdrawals.
- The API's read-only eligibility preview uses the deployed schema's `statusCode` and `amountUnits` fields.
- Withdrawal submission now fails closed at the server until a real sponsored payout worker is deployed. This is intentional: the earlier endpoint could reserve a user's internal balance even though no worker existed to send or settle the payout.
- The existing settlement helper accepts the deployed schema aliases, requires exact verified chain/contract/recipient/amount/hash proof before confirmation, and only refunds a submitted transaction after a verified reverted receipt.
- No Appwrite rows, ledger balances, treasury settings, or mining records were changed by this code update.

## What is still required before enabling withdrawals

This repository currently contains a signer helper and a receipt verifier, but it does not yet contain a deployed, durable payout worker wired into the existing Appwrite function. The signer helper submits a transaction directly; it is not a durable transaction outbox and must not be treated as safe automatic settlement on its own.

Before removing the server-side fail-closed guard, implement and independently test:

1. A secure sponsor/relayer signing service or managed relayer with narrowly scoped authority. Do not put a private key in source code, GitHub, browser storage, or ordinary Appwrite variables.
2. Durable idempotent broadcast handling. Persist a recoverable transaction intent before broadcast; after timeouts or worker restarts, reconcile by sender/nonce/hash and never create a second payout for the same request.
3. A single-claim worker lease, bounded retries, nonce management, receipt polling, confirmation depth, dropped/replaced transaction handling, and reorg reconciliation.
4. Atomic global treasury allocation, daily/weekly caps, and reserve accounting, plus a hard pause when the tBNB gas reserve or FUNDB token reserve is insufficient.
5. A verified failure/refund path and duplicate-delivery tests for every worker transition.
6. Server-side Appwrite secret configuration and a signed/authorized worker invocation. No client action may call the privileged worker.
7. A testnet end-to-end test with a dedicated low-balance test wallet, followed by read-only verification of the recipient balance and receipt.

The sponsor/relayer must pay all BSC Testnet gas. Users and the project owner must not be charged, and gas must never be deducted from mining rewards.

## Deployment boundary

This branch is isolated from production. The existing Appwrite database is shared across environments, and the current FundB Rewards API deployment is connected to a different branch. Do not apply schema writes or deploy this function until the shared-database and Appwrite deployment impact has been reviewed.
