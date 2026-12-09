# Payment runs and approval matrix

Priority: P0
Status: backend lifecycle controls, run hash, rejection, audit export, preview, remittance, and advanced matrix extensions implemented
Related: `PAYMENT_RUNS_PLAN.md`, `backend/migrations/0048_payment_runs.sql`,
`backend/migrations/0050_payment_run_hash.sql`,
`backend/migrations/0051_p0_completion.sql`,
`backend/migrations/0052_payment_approval_matrix.sql`

## Problem

OPES currently supports invoice-at-a-time decisions and approvals. A finance
lead cannot collect due payables, preview the cash impact, obtain tiered
approvals, execute the batch, retry only failures, and send remittance advice
from one auditable run.

## Target workflow

1. Select due and approved payables.
2. Preview debit total, available liquidity, policy exceptions, duplicates,
   expiring approvals, and vendor-detail risks.
3. Resolve the approval matrix for the run.
4. Obtain sequential or parallel approvals, including N-of-M rules.
5. Approve one run-level hash covering every selected payable and destination.
6. Fund once or reserve once according to the funding source.
7. Execute each item independently.
8. Retry failed items without invalidating queued or settled items.
9. Send remittance advice and reconcile the run.
10. Export the full prepare/approve/change/execute/reconcile audit trail.

## Run aggregate

A payment run records:

- organization, legal entity, department, currency, and total amount;
- cutoff and scheduled execution time;
- funding source and treasury reservation reference;
- selected payable decisions and their amount/route/destination snapshots;
- approval policy snapshot and resolved approver requirements;
- run-level approval hash;
- status, cancellation reason, retry count, and timestamps;
- remittance and reconciliation references.

## Approval matrix

The matrix must support:

- amount thresholds;
- vendor risk category;
- legal entity and department;
- sequential and parallel approval stages;
- N-of-M approval within a stage;
- preparer exclusion;
- delegated approvers with expiry and out-of-office windows;
- explicit rejection, cancellation, and approval expiry;
- one run-level approval hash in addition to decision-level approval lineage.

The implemented slice supports amount bands, vendor risk category, legal
entity, department, sequential and parallel approval stages, N-of-M approval
within a stage, role eligibility, preparer exclusion, expiring delegation
windows, explicit rejection, cancellation, and approval expiry. Submission
resolves the most specific matching rule, snapshots the resolved stages on the
run, and includes the matrix in the run-level approval hash. Approvers can act
directly or through an active delegation for an eligible delegator.

## Implemented controls

- Draft runs aggregate eligible payable decisions under one route and total,
  recording legal entity, department, and the highest vendor risk category.
- Submission resolves the most specific rule across amount, vendor risk, legal
  entity, and department, checks enough eligible approvers for every stage, and
  computes the immutable run hash.
- Approval stages run sequentially, with N-of-M distinct approvals inside each
  stage. Delegates may approve for an eligible delegator during an active,
  unexpired window.
- A submitted run can be rejected with a reason, closing it without
  materializing decision approvals.
- Execution queues eligible items independently and leaves queued items intact
  when another item fails.
- Cancellation is limited to draft or pending runs.
- `POST /payment-runs/preview` returns total, liquidity, duplicate, address,
  expiry, policy-block, and matrix blockers before a run is created.
- `GET /payment-runs/:runId/remittance` returns invoice, vendor, execution, and
  payment-advice delivery evidence; `POST /payment-runs/:runId/remittance/resend`
  requeues advice delivery.
- `GET /payment-runs/:runId/audit` exports the run, item snapshots, approvals,
  lifecycle audit events, and execution request actors.
- Vendor risk categories are managed through
  `GET /vendors` and `PUT /vendors/:vendorId/risk-category`.
- Approval delegations are managed through
  `GET/POST /payment-approval-delegations` and
  `POST /payment-approval-delegations/:delegationId/revoke`.

## Run hash

Each run item snapshots the selected decision's version, source version,
amount, destination, context hash, policy snapshot hash, and expiry at run
creation. Submission resolves the approval rule and computes a deterministic
`0x`-prefixed SHA-256 hash over:

- the organization, run, total, asset, and route;
- the legal entity, department, and vendor risk category;
- the preparer and resolved approval matrix, including every stage;
- every item snapshot, ordered by decision id.

The hash is stored on the run and exposed as `runHash`. Approval is refused when
the hash is missing. The hash is therefore immutable evidence of the batch and
destinations that were approved, independent of later reads of the decision.

## Batch preview

`POST /payment-runs/preview` computes before submission:

- total debit and per-currency totals;
- available operating liquidity and whether it covers the selected total;
- expired or expiring decisions and approvals;
- blocked policy checks;
- duplicate invoices or duplicate vendor destinations;
- vendor addresses that are not active, including cooling-off destinations;
- decisions already claimed by another run or execution;
- the resolved vendor risk category and sequential approval matrix.

Execution still revalidates each decision through the existing preflight path.

## Execution and failure handling

- Every run item executes independently.
- One failed vendor payment must not invalidate the run.
- Failed items remain retryable until cancelled.
- Cancellation after funding requires an explicit release or reallocation path.
- Settlement remains asynchronous and is owned by the existing worker and
  reconciliation paths.
- A run is not reconciled until every item is settled, reversed, or explicitly
  written off.

## Audit and reporting

Export must show, per run and per item:

- who prepared, submitted, approved, rejected, changed, executed, retried, and
  reconciled;
- policy and approval snapshots used at each step;
- funding reservations and releases;
- transaction hashes and payout references;
- remittance delivery evidence;
- ledger and accounting writeback references.

## API and UI surfaces

- create/list/get/cancel/retry runs;
- submit and approve/reject with matrix context;
- preview before submission;
- item-level status and failure detail;
- remittance JSON evidence and resend;
- audit export;
- finance dashboard for due, blocked, and awaiting-approval payables.

## Acceptance criteria

- A user can prepare and execute a weekly run without touching invoices one by
  one.
- Approval requirements are derived from the configured matrix, not hardcoded
  roles.
- A preparer cannot approve when segregation of duties is enabled.
- Every selected item and destination is covered by the run hash.
- A single failed item leaves the rest of the run executable and retryable.
- The audit export reconstructs the complete run lifecycle.

## Open questions

- Whether funding is modeled as a run-level reservation or one reservation per
  item with a run aggregate.
- Whether cancelled or partially executed runs can be cloned.
- How cross-currency runs are split into one execution batch per currency.
