BEGIN;

CREATE TABLE opes.payout_change_policies (
  organization_id uuid PRIMARY KEY REFERENCES opes.organizations(id),
  low_risk_hours smallint NOT NULL DEFAULT 24,
  standard_risk_hours smallint NOT NULL DEFAULT 48,
  high_risk_hours smallint NOT NULL DEFAULT 72,
  updated_by_membership_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK(low_risk_hours BETWEEN 1 AND 168),
  CHECK(standard_risk_hours BETWEEN 1 AND 168),
  CHECK(high_risk_hours BETWEEN 1 AND 168),
  CHECK(low_risk_hours<=standard_risk_hours),
  CHECK(standard_risk_hours<=high_risk_hours),
  FOREIGN KEY(organization_id,updated_by_membership_id)
    REFERENCES opes.organization_memberships(organization_id,id)
);

ALTER TABLE opes.vendor_payout_change_requests
  ADD COLUMN exception_reason text,
  ADD COLUMN exception_expires_at timestamptz,
  ADD COLUMN exception_approved_by_membership_id uuid,
  ADD COLUMN exception_approved_at timestamptz,
  ADD CONSTRAINT vendor_payout_change_requests_exception_check CHECK (
    (exception_reason IS NULL AND exception_expires_at IS NULL
      AND exception_approved_by_membership_id IS NULL
      AND exception_approved_at IS NULL)
    OR (exception_reason IS NOT NULL
      AND length(exception_reason) BETWEEN 3 AND 500
      AND exception_expires_at IS NOT NULL
      AND exception_approved_by_membership_id IS NOT NULL
      AND exception_approved_at IS NOT NULL)
  ),
  ADD FOREIGN KEY(organization_id,exception_approved_by_membership_id)
    REFERENCES opes.organization_memberships(organization_id,id);

ALTER TABLE opes.payout_change_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE opes.payout_change_policies FORCE ROW LEVEL SECURITY;

CREATE POLICY payout_change_policies_tenant_isolation
  ON opes.payout_change_policies
  USING (organization_id=opes.current_organization_id())
  WITH CHECK (organization_id=opes.current_organization_id());

INSERT INTO opes.schema_migrations(version)
VALUES('0053_payout_change_policy')
ON CONFLICT DO NOTHING;
COMMIT;
