BEGIN;

ALTER TABLE opes.payment_runs
  DROP CONSTRAINT IF EXISTS payment_runs_status_check;

ALTER TABLE opes.payment_runs
  ADD CONSTRAINT payment_runs_status_check CHECK (
    status IN (
      'DRAFT','PENDING_APPROVAL','APPROVED','EXECUTING','QUEUED',
      'PARTIAL','CANCELLED','REJECTED'
    )
  ),
  ADD COLUMN rejected_reason text,
  ADD COLUMN rejected_by_membership_id uuid,
  ADD COLUMN rejected_at timestamptz,
  ADD CONSTRAINT payment_runs_rejected_reason_check CHECK (
    rejected_reason IS NULL OR length(rejected_reason) BETWEEN 3 AND 500
  ),
  ADD CONSTRAINT payment_runs_rejected_state_check CHECK (
    (status='REJECTED' AND rejected_reason IS NOT NULL
      AND rejected_by_membership_id IS NOT NULL AND rejected_at IS NOT NULL)
    OR (status<>'REJECTED' AND rejected_reason IS NULL
      AND rejected_by_membership_id IS NULL AND rejected_at IS NULL)
  ),
  ADD FOREIGN KEY(organization_id,rejected_by_membership_id)
    REFERENCES opes.organization_memberships(organization_id,id);

ALTER TABLE opes.vendor_payout_change_requests
  DROP CONSTRAINT IF EXISTS vendor_payout_change_requests_status_check;

ALTER TABLE opes.vendor_payout_change_requests
  ADD CONSTRAINT vendor_payout_change_requests_status_check CHECK (
    status IN (
      'PENDING_VERIFICATION','PENDING_APPROVAL','COOLING_OFF',
      'ACTIVATED','REJECTED','CANCELLED'
    )
  ),
  ADD COLUMN cancelled_reason text,
  ADD COLUMN cancelled_by_membership_id uuid,
  ADD COLUMN cancelled_at timestamptz,
  ADD CONSTRAINT vendor_payout_change_requests_cancelled_reason_check CHECK (
    cancelled_reason IS NULL OR length(cancelled_reason) BETWEEN 3 AND 500
  ),
  ADD CONSTRAINT vendor_payout_change_requests_cancelled_state_check CHECK (
    (status='CANCELLED' AND cancelled_reason IS NOT NULL
      AND cancelled_by_membership_id IS NOT NULL AND cancelled_at IS NOT NULL)
    OR (status<>'CANCELLED' AND cancelled_reason IS NULL
      AND cancelled_by_membership_id IS NULL AND cancelled_at IS NULL)
  ),
  ADD FOREIGN KEY(organization_id,cancelled_by_membership_id)
    REFERENCES opes.organization_memberships(organization_id,id);

CREATE INDEX vendor_payout_change_requests_cooling_off_idx
  ON opes.vendor_payout_change_requests(
    organization_id,cooling_off_until
  )
  WHERE status='COOLING_OFF';

INSERT INTO opes.schema_migrations(version)
VALUES('0051_p0_completion')
ON CONFLICT DO NOTHING;
COMMIT;
