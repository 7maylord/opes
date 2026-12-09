# Payment runs and approval matrix

Priority: P0
Status: backend lifecycle controls, run hash, rejection, and audit export implemented; preview and advanced matrix extensions remain
Related: `PAYMENT_RUNS_PLAN.md`, `backend/migrations/0048_payment_runs.sql`,
`backend/migrations/0050_payment_run_hash.sql`,
`backend/migrations/0051_p0_completion.sql`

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

The implemented slice supports amount bands, role eligibility, parallel
distinct approvals, optional preparer exclusion, explicit rejection,
cancellation, and run-level decision approval materialization. The run-hash
slice adds immutable decision snapshots and a run-level approval hash. The audit
slice records run lifecycle events and exposes an export containing run state,
items, approvals, audit events, and execution actors. Vendor risk, entity,
department, sequential stages, and delegates remain to be built.

## Implemented controls

- Draft runs aggregate eligible payable decisions under one route and total.
- Submission resolves the most specific amount rule, checks enough eligible
  approvers, and computes the immutable run hash.
- Distinct approvals are recorded in parallel until the required threshold is
  reached.
- A submitted run can be rejected with a reason, closing it without
  materializing decision approvals.
- Execution queues eligible items independently and leaves queued items intact
  when another item fails.
- Cancellation is limited to draft or pending runs.
- `GET /payment-runs/:runId/audit` exports the run, item snapshots, approvals,
  lifecycle audit events, and execution request actors.

## Run hash

Each run item snapshots the selected decision's version, source version,
amount, destination, context hash, policy snapshot hash, and expiry at run
creation. Submission resolves the approval rule and computes a deterministic
`0x`-prefixed SHA-256 hash over:

- the organization, run, total, asset, and route;
- the preparer and resolved approval policy;
- every item snapshot, ordered by decision id.

The hash is stored on the run and exposed as `runHash`. Approval is refused when
the hash is missing. The hash is therefore immutable evidence of the batch and
destinations that were approved, independent of later reads of the decision.

## Batch preview

Preview must be computed before submission and rechecked at execution:

- total debit and per-currency totals;
- available operating liquidity and reservations;
- expired or expiring decisions and approvals;
- blocked policy checks;
- duplicate invoices or duplicate vendor destinations;
- recent payout-detail changes and cooling-off status;
- decisions already claimed by another run or execution.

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
- remittance download and resend;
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
