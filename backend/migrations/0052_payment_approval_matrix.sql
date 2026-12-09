BEGIN;

ALTER TABLE opes.vendors
  ADD COLUMN risk_category text NOT NULL DEFAULT 'STANDARD',
  ADD CONSTRAINT vendors_risk_category_check CHECK (
    risk_category IN ('LOW','STANDARD','HIGH')
  );

ALTER TABLE opes.payment_approval_rules
  ADD COLUMN vendor_risk_categories text[] NOT NULL
    DEFAULT ARRAY['LOW','STANDARD','HIGH']::text[],
  ADD COLUMN legal_entities text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN departments text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD CONSTRAINT payment_approval_rules_risk_check CHECK (
    vendor_risk_categories <@ ARRAY['LOW','STANDARD','HIGH']::text[]
  );

CREATE TABLE opes.payment_approval_rule_stages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  rule_id uuid NOT NULL,
  stage_order smallint NOT NULL,
  required_approvals smallint NOT NULL,
  approver_roles text[] NOT NULL,
  exclude_preparer boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,id),
  UNIQUE(organization_id,rule_id,stage_order),
  CHECK(stage_order BETWEEN 1 AND 10),
  CHECK(required_approvals BETWEEN 1 AND 10),
  CHECK(cardinality(approver_roles)>0),
  CHECK(approver_roles <@ ARRAY['OWNER','ADMIN','APPROVER']::text[]),
  FOREIGN KEY(organization_id,rule_id)
    REFERENCES opes.payment_approval_rules(organization_id,id)
);

INSERT INTO opes.payment_approval_rule_stages(
  organization_id,rule_id,stage_order,required_approvals,approver_roles,
  exclude_preparer
)
SELECT organization_id,id,1,required_approvals,approver_roles,exclude_preparer
FROM opes.payment_approval_rules
ON CONFLICT(organization_id,rule_id,stage_order) DO NOTHING;

ALTER TABLE opes.payment_runs
  ADD COLUMN legal_entity text,
  ADD COLUMN department text,
  ADD COLUMN vendor_risk_category text NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN approval_stages jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN current_approval_stage smallint NOT NULL DEFAULT 1,
  ADD COLUMN approval_expires_at timestamptz,
  ADD CONSTRAINT payment_runs_vendor_risk_check CHECK (
    vendor_risk_category IN ('LOW','STANDARD','HIGH')
  ),
  ADD CONSTRAINT payment_runs_legal_entity_check CHECK (
    legal_entity IS NULL OR length(legal_entity) BETWEEN 1 AND 120
  ),
  ADD CONSTRAINT payment_runs_department_check CHECK (
    department IS NULL OR length(department) BETWEEN 1 AND 120
  ),
  ADD CONSTRAINT payment_runs_stages_check CHECK (
    jsonb_typeof(approval_stages)='array'
  ),
  ADD CONSTRAINT payment_runs_current_stage_check CHECK (
    current_approval_stage BETWEEN 1 AND 10
  );

ALTER TABLE opes.payment_run_approvals
  ADD COLUMN stage_order smallint NOT NULL DEFAULT 1,
  ADD COLUMN delegated_to_membership_id uuid,
  ADD COLUMN delegation_id uuid,
  ADD CONSTRAINT payment_run_approvals_stage_check CHECK (
    stage_order BETWEEN 1 AND 10
  ),
  ADD FOREIGN KEY(organization_id,delegated_to_membership_id)
    REFERENCES opes.organization_memberships(organization_id,id);

CREATE TABLE opes.payment_approval_delegations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  delegator_membership_id uuid NOT NULL,
  delegate_membership_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE',
  created_by_membership_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,id),
  CHECK(delegator_membership_id<>delegate_membership_id),
  CHECK(ends_at>starts_at),
  CHECK(length(reason) BETWEEN 3 AND 500),
  CHECK(status IN ('ACTIVE','REVOKED')),
  FOREIGN KEY(organization_id,delegator_membership_id)
    REFERENCES opes.organization_memberships(organization_id,id),
  FOREIGN KEY(organization_id,delegate_membership_id)
    REFERENCES opes.organization_memberships(organization_id,id),
  FOREIGN KEY(organization_id,created_by_membership_id)
    REFERENCES opes.organization_memberships(organization_id,id)
);

CREATE INDEX payment_approval_delegations_active_idx
  ON opes.payment_approval_delegations(
    organization_id,delegate_membership_id,starts_at,ends_at
  )
  WHERE status='ACTIVE';

ALTER TABLE opes.payment_run_approvals
  ADD FOREIGN KEY(organization_id,delegation_id)
    REFERENCES opes.payment_approval_delegations(organization_id,id);

ALTER TABLE opes.payment_approval_rule_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE opes.payment_approval_rule_stages FORCE ROW LEVEL SECURITY;
ALTER TABLE opes.payment_approval_delegations ENABLE ROW LEVEL SECURITY;
ALTER TABLE opes.payment_approval_delegations FORCE ROW LEVEL SECURITY;

CREATE POLICY payment_approval_rule_stages_tenant_isolation
  ON opes.payment_approval_rule_stages
  USING (organization_id=opes.current_organization_id())
  WITH CHECK (organization_id=opes.current_organization_id());
CREATE POLICY payment_approval_delegations_tenant_isolation
  ON opes.payment_approval_delegations
  USING (organization_id=opes.current_organization_id())
  WITH CHECK (organization_id=opes.current_organization_id());

INSERT INTO opes.schema_migrations(version)
VALUES('0052_payment_approval_matrix')
ON CONFLICT DO NOTHING;
COMMIT;
