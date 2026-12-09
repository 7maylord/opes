# Payment runs and approval matrix

Status: lifecycle controls, run hash, rejection, preview, remittance, audit export, and advanced approval matrix implemented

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
- Persist amount-banded approval rules per organization, including vendor risk,
  legal entity, and department criteria.
- Persist sequential approval stages with N-of-M approvals inside each stage.
- Resolve the most specific rule, snapshot the stages on the run, and include
  the resolved matrix in the immutable run hash.
- Support expiring approver delegations for out-of-office coverage.
- Preview total debit, liquidity, duplicate invoices/destinations, address
  state, expiries, policy blocks, and the resolved matrix.
- Reject a submitted run with a reason without materializing approvals.
- Record prepare, submit, approval, rejection, cancellation, and execution audit
  events.
- Export remittance evidence and requeue payment-advice delivery.
- Expose authenticated tenant APIs for creating, previewing, reading,
  submitting, approving, rejecting, executing, and cancelling runs, exporting
  the run audit and remittance, plus managing approval rules, delegations, and
  vendor risk categories.

## State machine

```text
DRAFT -> PENDING_APPROVAL -> APPROVED -> EXECUTING -> QUEUED
                                                    -> PARTIAL (retryable)
DRAFT/PENDING_APPROVAL -> CANCELLED
PENDING_APPROVAL -> REJECTED
```

## Data model

- `payment_approval_rules`: amount band, vendor risk, legal entity, department,
  required approvals, allowed roles, preparer exclusion.
- `payment_approval_rule_stages`: sequential stages and stage-level N-of-M.
- `payment_approval_delegations`: delegator, delegate, active window, reason.
- `payment_runs`: run status, run hash, total, route snapshot, legal entity,
  department, vendor risk, resolved stage snapshot, current stage, approval
  expiry, preparer, and timestamps.
- `payment_run_items`: decision and destination snapshots, amount, queue status,
  execution id, failure reason.
- `payment_run_approvals`: one row per distinct approver, role, stage, and
  delegation when used.

## Authorization

- Owners and admins can create, submit, cancel, and execute runs.
- Owners, admins, and approvers can approve when the current stage allows their
  role, or when an active delegation grants them the delegator's slot.
- A run preparer may be excluded per stage.
- Approval requires a distinct organization membership.
- Approval expires after 72 hours from submission.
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

- Unit tests for decision validation, rule matching, sequential stages,
  delegation, preview blockers, preparer/role enforcement, approval threshold
  transition, decision-approval materialization, run-hash determinism,
  execution, partial failure, rejection, and audit export.
- Backend lint, build, and unit tests.
- Database migration applied against a fresh PostgreSQL database.
