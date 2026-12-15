# FundB gas-sponsored withdrawal staging design

## Safety boundary
This branch is isolated from production. It contains policy and request orchestration code only. It does not call Appwrite, read a wallet, sign, broadcast, deploy, or transfer. No endpoint is registered and no payout is enabled.

Approved token identity:
- Network: BNB Smart Chain Testnet, chain ID 97
- Contract: `0x6903A593920F9aA15D0673048A4D4eb40c5eE827`
- Decimals: 18
- Initial holder: `0xeccfc01cbf7dcbfad98f87485361f70c8080e833`

## Appwrite database inspection
Read-only inspection of the existing `fundB_database` confirms these existing tables:
- `fundBusers_ledger` (table ID), currently with `testnetBalance` as a double and a unique `userId` index;
- `withdrawal_requests`, currently with `amount` as a double, `status` string size 20, and no idempotency index;
- `mining_audit_log`, currently with `amount` as a double;
- `mining_session_locks`, used by mining session code and must not be repurposed for withdrawals.

No Appwrite schema changes were made.

## Transaction/concurrency finding
Appwrite's current TablesDB transaction documentation states that staged row operations commit atomically, staged operations see earlier staged changes, and commit fails with a conflict if an affected row changed outside the transaction. See https://appwrite.io/docs/products/databases/tablesdb/transactions.

This is a useful optimistic-concurrency primitive, but the final adapter must still be integration-tested for the exact read/stage/commit sequence. Every withdrawal request must transactionally update both the user's ledger row and one global treasury-control row. This makes concurrent requests contend on shared state. All balance-changing mining claim code must also update the exact-unit ledger row transactionally; otherwise the withdrawal reservation could race with claims.

The request service requires a store adapter exposing `runSerializable(callback)`. It is deliberately not connected to the Appwrite REST API yet. The adapter must:
1. begin a TablesDB transaction;
2. read the ledger, idempotency request, active request and treasury row in the transaction's consistent view;
3. stage ledger reservation, treasury reservation/capacity, request creation and audit creation in that same transaction;
4. commit atomically;
5. surface commit conflicts without retrying a potentially ambiguous write;
6. roll back on any staging error.

Do not implement this as independent reads and ordinary writes. If transaction-bound reads do not provide the required conflict behavior, use a database primitive that does; do not weaken the guard.

## Request service added on this branch
`withdrawal-request-service.js`:
- accepts only the authenticated user ID supplied by the server after Appwrite JWT verification;
- requires the destination to match the wallet already registered in the user's ledger;
- requires exact integer base-unit balance fields and never falls back to legacy floating-point balance;
- validates 21–105 FUNDB, seven consecutive main-mining days, weekly cooldown, available balance and one active request per user;
- uses a hashed idempotency key;
- reserves user balance and global allocation/daily/weekly capacity;
- writes request, ledger, treasury and audit changes through one serializable adapter contract;
- does not check or spend sponsor gas; the separate payout worker must hold a request in `PENDING_SPONSOR_FUNDS` when gas or token reserve is insufficient.

The current test suite uses an in-memory serializable adapter and a mocked Appwrite REST adapter. It validates orchestration and request construction, not live Appwrite transaction conflict behavior. Do not describe these unit tests as a live Appwrite concurrency test. Unresolved daily/weekly reservations are carried forward across cap-window boundaries so queued requests cannot silently stop counting against the limits.

## Additive schema migration required (not applied)
All schema changes must be reviewed and applied only after a backup and migration rehearsal:
- `fundBusers_ledger`: add `balanceUnits` string, `reservedWithdrawalUnits` string default `0`, `activeWithdrawalRequestId` string, and optionally a migration status field. Existing `testnetBalance` remains for compatibility only; it must never be used for withdrawal arithmetic.
- `withdrawal_requests`: add `amountUnits` string, `idempotencyKey` string with a unique index, `chainId` integer, `tokenContract` string, `updatedAt` datetime, `failureCode` string, `processingLeaseId` string, `broadcastAt` datetime, `confirmedAt` datetime; increase `status` size to at least 32.
- `mining_audit_log`: add `withdrawalRequestId`, `amountUnits`, and `eventDetails`.
- Add one table `withdrawal_treasury_control` inside the existing `fundB_database`, with a single controlled row containing `featureEnabled`, `allocationUnits`, `paidUnits`, `reservedUnits`, `dailyCapUnits`, `dailyPaidUnits`, `dailyReservedUnits`, `dailyWindowStart`, `weeklyCapUnits`, `weeklyPaidUnits`, `weeklyReservedUnits`, `weeklyWindowStart`, and `updatedAt`. Use string columns for 18-decimal base-unit values; a 64-bit integer cannot represent the full 10-billion-token supply in 18-decimal units.
- Add indexes for user/status and unique idempotency. Avoid reusing `mining_session_locks`.

Legacy double migration rule: do not blindly cast the old `testnetBalance`. Validate every value, convert from its canonical decimal representation to 18-decimal units, detect values with more than 18 meaningful decimal places or binary-rounding artifacts, reconcile totals, and keep withdrawals disabled for any row that cannot be proven exact. Do not silently round or invent missing balances.

## Request state and finalization
A request starts as `PENDING`. A worker may later move it to `PENDING_SPONSOR_FUNDS` when sponsor gas/token reserves are insufficient, or to `PROCESSING` after acquiring a payout lease. The user balance and treasury reservations remain held until a definitive outcome. On successful on-chain receipt, the worker must atomically reduce the ledger balance, release its reservation, update `lastWeeklyWithdrawalAt`, update treasury paid/reserved totals, store the transaction hash and mark `CONFIRMED`. On definitive failure or authorized cancellation, release reservations without reducing earned balance. An ambiguous broadcast must remain reserved and be reconciled by hash and nonce before retry.

## Sponsor and signer
The existing basic ERC-20 source does not expose EIP-2612, EIP-3009 or ERC-2771 gasless authorization. A separate payout wallet must send ordinary ERC-20 transfers and pay its own gas. If sponsor gas is zero/low, requests remain queued; users do not pay gas, but the sponsor must be funded. Use an external KMS/HSM/managed signer. Never store a private key or seed phrase in the repo, frontend, Appwrite row, or logs.

## Validation record
The previous policy test run passed. The new request-service tests validate the pure service using an in-memory serializable adapter only. They do not prove Appwrite integration, schema migration, signer behavior, or end-to-end payouts.

## Activation gate
No Appwrite schema changes, Appwrite deployment, signer connection, token transfer or production branch change is authorized by this staging package. Keep the feature disabled until Appwrite transaction conflict tests, mining claim integration, migration, signer, sponsor reserve, reconciliation and end-to-end testnet gates pass.
