# FundB gas-sponsored withdrawal staging design

## Safety boundary

This branch is isolated from production. This package is policy-only: it does not call Appwrite, read a wallet, sign, broadcast, deploy, or transfer tokens. Do not connect it to a live payout route until the migration and concurrency controls below are implemented and tested.

Approved token identity (hard-coded as a confirmation guard, not a signer):
- Network: BNB Smart Chain Testnet, chain ID 97
- Contract: `0x6903A593920F9aA15D0673048A4D4eb40c5eE827`
- Decimals: 18
- Holder: `0xeccfc01cbf7dcbfad98f87485361f70c8080e833`

## Exact arithmetic

All new withdrawal amounts and reservations must be represented as integer 18-decimal base units, serialized as decimal strings. Never use JavaScript floating-point arithmetic for token transfer amounts. Existing `testnetBalance` is a legacy double; a migration must validate and convert it exactly before enabling withdrawals. Until then the withdrawal route must remain disabled.

## Required atomic request transaction

A production-quality request path must, in one Appwrite TablesDB transaction:
1. reserve the user's available ledger amount (without deducting the earned balance);
2. create one withdrawal request using a deterministic, unique idempotency key;
3. create its audit event;
4. reserve the corresponding global payout allocation and daily/weekly budget.

The current schema does not contain all required columns or a treasury control row. A read-then-write sequence without a concurrency primitive is NOT safe: simultaneous requests can overspend a balance or global reserve. Implement a database-backed serialization/locking strategy with lease ownership, expiry and crash recovery, and prove it under concurrent tests before enabling requests. Do not assume that a transaction by itself provides conditional compare-and-swap semantics.

## Payout worker

The worker must use a dedicated, separately funded payout wallet and an external KMS/HSM/managed signer. It must:
- validate the approved chain and contract on every run;
- reconcile wallet token balance and native gas balance;
- reserve token allocation, daily limit, weekly limit and minimum gas buffer;
- pause in PENDING_SPONSOR_FUNDS when either reserve is insufficient;
- persist a unique processing lease before broadcasting;
- persist the transaction hash before waiting for receipt;
- reconcile ambiguous timeouts by looking up the known hash and wallet nonce before any retry;
- never broadcast a second transfer merely because a response timed out;
- mark CONFIRMED and release/finalize ledger reservations only after a successful receipt;
- release reservations only after a definitive failure or authorized cancellation, never on an ambiguous broadcast result.

## Required Appwrite schema migration (not applied)

Additive schema work must be reviewed before applying to the shared FundB database:
- ledger: `reservedWithdrawalUnits` string, default `0`;
- withdrawal request: `idempotencyKey` (unique index), `amountUnits` string, `chainId` integer, `tokenContract` string, `updatedAt` datetime, `failureCode` string, `processingLeaseId` string, `broadcastAt` datetime, `confirmedAt` datetime;
- increase withdrawal `status` length to at least 32;
- audit: request ID, event details and exact amount units;
- treasury control: one row containing fixed allocation units, paid/reserved units, daily/weekly caps and usage windows;
- serialization primitive: a unique lock/lease resource whose acquisition and recovery semantics are proven against concurrent requests.

Do not store private keys, seed phrases, raw signing credentials or provider secrets in repository files or browser code.

## Required state transitions

`PENDING -> PENDING_SPONSOR_FUNDS | PROCESSING | CANCELLED | FAILED`

`PENDING_SPONSOR_FUNDS -> PENDING | PROCESSING | CANCELLED | FAILED`

`PROCESSING -> CONFIRMED | FAILED | PENDING_SPONSOR_FUNDS`

Terminal states: `CONFIRMED`, `FAILED`, `CANCELLED`. A transition to CONFIRMED requires a successful receipt, transaction hash, chain ID 97 and the exact approved token address.

## Gas-zero behavior

If the sponsor gas balance is below the configured reserve, do not sign or broadcast. Keep the request pending and alert the administrator. Testnet faucet funds may support test-only operation; mainnet requires real BNB. Users never need to supply gas, but the sponsor must.

## Contract compatibility

The selected source is a basic ERC-20 without EIP-2612, EIP-3009, ERC-2771 or an equivalent transfer authorization. Therefore the existing token cannot accept user-authorized gasless meta-transactions. The dedicated payout wallet must send ordinary ERC-20 transfers and pay its own gas.

## Current implementation status

The current staging policy package contains the pure exact-unit policy engine, strict state-transition guard, sponsor reserve checks and automated unit tests. It does not yet contain an Appwrite request endpoint, a transaction broadcaster, a signer adapter, or a schema migration executor. Those are deliberately not enabled until the concurrency/lease design and schema are implemented and verified. No withdrawal action is registered in the existing API by this commit.

## Validation record

A GitHub Actions run is required after each policy/test correction. The reservation arithmetic regression fixture was corrected to expect 79 + 21 = 100 FUNDB reserved units. Do not treat an earlier failed run as evidence that the latest commit passed.

## Activation gate

No live Appwrite schema changes, Appwrite deployment, signer connection, token transfer or production branch change is authorized by this staging package. Keep the feature disabled until concurrency, schema, signer, reserve, reconciliation and end-to-end test gates pass.
