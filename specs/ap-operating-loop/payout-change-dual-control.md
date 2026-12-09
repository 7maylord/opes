# Payout-change dual control

Priority: P0
Status: dual control, masked vendor history, cancellation, cooling-off queue, configurable risk tiers, exception approval, and audit export implemented
Related: `vendor_payout_addresses`, vendor portal, approval inbox, payment preflight,
`backend/migrations/0049_payout_change_dual_control.sql`,
`backend/migrations/0051_p0_completion.sql`,
`backend/migrations/0053_payout_change_policy.sql`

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

## Implemented slice

The first backend slice adds a `vendor_payout_change_requests` aggregate and
distinct-approval records. A replacement address created by an organization
member or through the vendor portal now opens a change request instead of using
the single-user verification path.

- Out-of-band verification requires a callback plus either a known-contact
  confirmation or a signed vendor confirmation.
- Two distinct `OWNER`, `ADMIN`, or `APPROVER` memberships must approve; the
  requester is excluded.
- Final approval starts a cooling-off period selected by the vendor's risk
  category. The new address remains `PENDING_REVIEW`, so invoices and payment
  decisions cannot bind to it.
- Cooling-off durations are configurable per organization through
  `GET/PUT /payout-change-policy`, defaulting to 24 hours for low risk, 48 for
  standard, and 72 for high risk.
- A non-requester can approve a separately audited cooling-off exception with an
  explicit reason and expiry through
  `POST /payout-change-requests/:requestId/exception`. Activation uses the
  exception only while it is unexpired.
- Activation after cooling-off or an active exception supersedes the prior
  active address, activates the new address, and records audit events.
- Rejection closes the request, rejects the new address, and restores the
  vendor's status from its remaining active addresses.
- Cancellation is available while the request is awaiting verification,
  awaiting approval, or cooling off. It rejects the pending address, restores
  the vendor's status, and records an audit event.
- `GET /payout-change-requests/cooling-off` is the finance queue, ordered by the
  next cooling-off expiry.
- `GET /payout-change-requests/:requestId/audit` exports the request,
  verification, approvals, and complete audit-event history.
- The approval inbox exposes pending and cooling-off payout changes.
- The vendor portal returns masked destinations and change-request history with
  status, cooling-off, activation, rejection, and cancellation timestamps. Full
  destination addresses are never returned by the portal status endpoint.
- Tenant APIs live under
  `/organizations/:organizationId/payout-change-requests`.

Still open: fiat bank-account changes.

## Open questions

- Whether bank-account changes for fiat payouts use the same aggregate or a
  provider-specific extension.
- Whether high-risk vendors require a third approver or a second verification
  channel.
