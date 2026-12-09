# Payment runs and approval matrix

Status: lifecycle controls, run hash, rejection, and audit export implemented

## Problem

OPES currently approves and executes one invoice decision at a time. Real
businesses operate in payment runs: a finance lead collects due payables,
reviews exceptions and liquidity, obtains the required approvals, executes the
batch, retries failures, and sends remittance advice.

The current approval model also records one active approval per decision and
authorizes by role only. It cannot express amount-based approval tiers, multiple
approvers, preparer exclusion, or a run-level approval snapshot.

## First slice

- Persist a payment run with its selected payment decisions.
- Snapshot each selected decision's destination, hashes, expiry, and version on
  the run item.
- Compute and persist an immutable run-level approval hash at submission.
- Persist amount-banded approval rules per organization.
- Submit a run against the highest matching approval rule.
- Require distinct, role-eligible approvals before the run becomes executable.
- Materialize decision-level approvals when the run threshold is reached so the
  existing execution pipeline can safely execute the decisions.
- Queue each approved decision through the existing `PaymentExecutionService`.
- Record queued and failed run items instead of failing the entire run.
- Reject a submitted run with a reason without materializing approvals.
- Record prepare, submit, approval, rejection, cancellation, and execution audit
  events.
- Expose authenticated tenant APIs for creating, reading, submitting, approving,
  rejecting, executing, and cancelling runs, exporting the run audit, plus
  listing and creating approval rules.

## State machine

```text
DRAFT -> PENDING_APPROVAL -> APPROVED -> EXECUTING -> QUEUED
                                                    -> PARTIAL (retryable)
DRAFT/PENDING_APPROVAL -> CANCELLED
PENDING_APPROVAL -> REJECTED
```

## Data model

- `payment_approval_rules`: amount band, required approvals, allowed roles,
  preparer exclusion.
- `payment_runs`: run status, run hash, total, route snapshot, resolved approval
  policy, preparer, and timestamps.
- `payment_run_items`: decision and destination snapshots, amount, queue status,
  execution id, failure reason.
- `payment_run_approvals`: one row per distinct approver and role.

## Authorization

- Owners and admins can create, submit, cancel, and execute runs.
- Owners, admins, and approvers can approve when the resolved rule allows their
  role.
- A run preparer may be excluded by rule.
- Approval requires a distinct organization membership.
- Existing payment decisions must still be accepted, unexpired, unblocked, and
  free of an existing execution before they can be added to a run.

## Execution

Execution reuses `PaymentExecutionService.requestDecisionExecution()`. A run is
marked `PARTIAL` when some decisions queue and others fail. Failed items can be
retried by executing the run again. Chain settlement remains asynchronous and is
still owned by the existing worker and reconciliation paths.

## Non-goals for this slice

- Frontend payment-run screens.
- Scheduled/cutoff-aware run execution.
- Partial invoice payments.
- Crosschain runs with mixed routes; the first slice requires one route per run.
- Retroactively replacing the existing single-decision approval endpoint.

## Verification

- Unit tests for decision validation, rule matching, preparer/role enforcement,
  approval threshold transition, decision-approval materialization, run-hash
  determinism, execution, partial failure, rejection, and audit export.
- Backend lint, build, and unit tests.
- Database migration applied against a fresh PostgreSQL database.
