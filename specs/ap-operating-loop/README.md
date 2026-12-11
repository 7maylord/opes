# AP operating-loop roadmap

This directory specifies the accounts-payable operating layer OPES needs for a
2–30 person business. The priority is operational completeness, not more chains
or more agent autonomy.

## Priority

| Priority | Feature | Spec | Status |
| --- | --- | --- | --- |
| P0 | Payment runs and configurable approval matrix | [payment-runs.md](payment-runs.md) | Lifecycle controls, run hash, rejection, and audit export implemented |
| P0 | Dual control for vendor payout-detail changes | [payout-change-dual-control.md](payout-change-dual-control.md) | Dual control, masked vendor history, cancellation, cooling-off queue, and audit export implemented |
| P1 | QuickBooks Online and Xero integration | [quickbooks-xero.md](quickbooks-xero.md) | Inbound sync, settlement writeback, retry, and duplicate review implemented |
| P2 | Invoice currency, partials, offsets, and terms | [invoice-economics.md](invoice-economics.md) | Specified |
| P2 | Email, mobile, Slack, and Teams approvals | [out-of-app-approvals.md](out-of-app-approvals.md) | Specified |

## Why this order

The missing layer is the normal weekly AP loop: review due payables, understand
cash and exceptions, approve the batch, fund and execute it, retry failures,
send remittance advice, reconcile, and close the books.

Payment runs and payout-change controls come first because they make OPES usable
and defensible for daily finance work. Accounting sync removes a major adoption
blocker outside crypto-native vendors. Invoice economics and out-of-app approvals
improve real invoice terms and keep approvals moving.

## Cross-cutting invariants

- Evidence, policy snapshots, reservations, idempotency, outbox jobs, ledger
  posting, and audit lineage remain the foundation.
- Approval context is immutable after approval.
- A payment is not vendor-settled until the vendor receives the expected value.
- One failed item does not invalidate the rest of a run.
- Segregation-of-duties rules apply across web, email, mobile, Slack, and Teams.
- Every external sync and payout has a visible failure and retry path.
- No new chain, agent-autonomy, or yield work takes priority over this roadmap.

## Implementation status

The current payment-run slice includes the run aggregate, amount-banded approval
rules, role eligibility, parallel distinct approvals, preparer exclusion,
decision-approval materialization, partial execution, retry, explicit rejection,
cancellation, tenant APIs, decision-destination snapshots, an immutable
run-level approval hash, lifecycle audit events, and an audit export. The full
scope, including vendor/entity/department rules, sequential stages, delegates,
preview, and remittance, remains in [payment-runs.md](payment-runs.md).

The current payout-change slice includes replacement-address change requests,
out-of-band verification, two distinct approver records with requester
exclusion, a fixed 48-hour cooling-off, activation and rejection, payment
blocking through the existing `PENDING_REVIEW` address state, cancellation,
approval-inbox visibility, a finance cooling-off queue, masked vendor-portal
destinations and change history, and audit events with an audit export. The full
scope, including configurable risk tiers, exception approval, and fiat
bank-account changes, remains in
[payout-change-dual-control.md](payout-change-dual-control.md).

The current QuickBooks Online and Xero slice includes OAuth refresh-token
connections with encrypted rotating tokens, incremental inbound sync for
suppliers, purchase orders, receipts, and bills, provider-specific record
versions, settlement note writeback, per-attempt idempotency and failure history,
owner/admin retry of dead-lettered writebacks, and grouped duplicate-writeback
review with an audited resolution note. The full scope, including AP aging,
bank statement import and matching, and month-end export, remains in
[quickbooks-xero.md](quickbooks-xero.md).
