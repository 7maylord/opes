# Payout-change dual control

Priority: P0
Status: specified; not implemented
Related: `vendor_payout_addresses`, vendor portal, approval inbox, payment preflight

## Problem

Vendor payment-detail changes are the highest-risk fraud path in accounts
payable. OPES already keeps payout-address versions, marks the vendor
`ADDRESS_REVIEW`, and requires verification before an address becomes
`VERIFIED_ACTIVE`. That is necessary but not sufficient: one person can still
introduce and verify a new destination, and a payment can use a recently
changed destination without a mandatory cooling-off period.

## Target behavior

A payout-detail change is a controlled request, not a single update.

1. A request records the old and new destination, vendor, requester, reason,
   and supporting evidence.
2. Out-of-band verification is recorded before approval:
   - callback to a known contact;
   - confirmation from a known email or phone channel;
   - signed vendor confirmation;
   - verifier identity, timestamp, and notes.
3. Two distinct authorized users approve the change.
4. The requester cannot be the sole approver.
5. A cooling-off period starts after final approval. During cooling-off, the
   destination may not receive payments unless a separately audited exception
   is approved.
6. Any payment decision bound to the new destination is blocked until the
   cooling-off period expires.
7. The vendor portal shows a masked destination, the change history, status,
   and next eligible payment date.
8. Superseding a destination preserves all old versions and in-flight
   decisions that referenced them.

## Data model

Add a `vendor_payout_change_requests` aggregate containing:

- organization, vendor, environment, chain, asset, old and new address version;
- requester and reason;
- verification checklist results and evidence references;
- approval stage state and distinct approvers;
- cooling-off start/end and any approved exception;
- status (`DRAFT`, `PENDING_VERIFICATION`, `PENDING_APPROVAL`, `COOLING_OFF`,
  `ACTIVE`, `REJECTED`, `CANCELLED`);
- resulting `vendor_payout_addresses` row and audit references.

The existing address table remains the destination source of truth. The change
request owns the control workflow around activation.

## Payment integration

- Payment planning and execution preflight must check the destination version's
  change request state.
- A destination still in cooling-off must produce a hard policy block, not a
  warning.
- An exception requires an explicit reason, expiry, and a user who did not
  request the change.
- Recurring payments and escrow milestones must use the same block.

## API and UI

- create/read/list/cancel payout-change requests;
- record verification evidence;
- approve or reject with distinct-approver enforcement;
- vendor portal view with masked destination and history;
- finance queue for cooling-off expiries and blocked payments;
- audit export of every change.

## Acceptance criteria

- A new payout destination cannot receive money without two distinct approvals
  and an elapsed cooling-off period.
- The requester cannot unilaterally complete the change.
- Every payment using the destination is blocked while cooling off.
- The vendor portal exposes status and history without leaking the full
  destination.
- Old destination versions and in-flight decisions remain auditable.

## Open questions

- Default cooling-off duration by organization and vendor risk category.
- Whether bank-account changes for fiat payouts use the same aggregate or a
  provider-specific extension.
- Whether high-risk vendors require a third approver or a second verification
  channel.
