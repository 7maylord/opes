# Out-of-app approvals

Priority: P2
Status: specified; not implemented
Related: approval inbox, notification email worker, payment runs, approval matrix

## Problem

Approvals currently require a finance user to open the dashboard. In a small
business, owners and approvers are often away from the web app. Approvals stall,
payment runs miss cutoffs, and finance teams fall back to chat or email.

## Target behavior

Approvers can act through secure, context-rich channels:

- email magic link;
- mobile push;
- Slack;
- Microsoft Teams;
- expiring one-click approval links.

Every external action must map back to the same approval aggregate and audit
trail as an in-app action.

## Approval challenge model

Add an `approval_challenges` record containing:

- organization, approver membership, and approval target;
- target type and target id, such as a payment run or payout-change request;
- approval hash covering the exact context shown to the approver;
- channel and delivery destination;
- single-use token hash, issued time, expiry, and consumption time;
- decision (`APPROVED`, `REJECTED`), reason, and resulting approval id;
- escalation state and last reminder time.

Raw tokens must never be stored. Links must be single-use, expire quickly, and be
invalidated when the underlying approval context changes.

## Security requirements

- Bind the token to the exact approval hash and target version.
- Require re-authentication for high-value or high-risk approvals.
- Do not expose full bank details or payout destinations in link previews.
- Enforce the same role, matrix, preparer-exclusion, and distinct-approver rules
  as in-app approval.
- Revoke outstanding challenges after approval, rejection, cancellation, or
  context change.
- Record IP, user agent, channel, and delivery evidence.
- Rate-limit and monitor token guessing.

## Escalation

- Remind approvers before cutoff and before challenge expiry.
- Escalate to the next configured approver or owner after a threshold.
- Mark runs at risk when required approvals cannot complete before cutoff.
- Stop escalation after approval, rejection, or cancellation.

## API and UI

- send approval requests by channel;
- resend or revoke a challenge;
- email/mobile/Slack/Teams action pages with full context;
- in-app view of delivery, expiry, and escalation state;
- audit export of channel, delivery, and decision evidence.

## Acceptance criteria

- An approver can approve or reject a run from email, mobile push, Slack, or
  Teams without opening the dashboard.
- The action is single-use, expires, and cannot be replayed after context
  changes.
- The same approval matrix and segregation-of-duties rules apply everywhere.
- Finance can see who was asked, when, on which channel, and what they decided.
- Stalled approvals trigger reminders and escalation before the cutoff.

## Open questions

- Which channel launches first: email magic link or mobile push.
- Whether Slack/Teams actions require an organization-level workspace binding.
- Which approval values require step-up authentication.
- How long approval links remain valid for low-risk versus high-risk actions.
