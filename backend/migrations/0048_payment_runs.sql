BEGIN;

CREATE TABLE opes.payment_approval_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  min_amount_atomic bigint NOT NULL DEFAULT 0,
  max_amount_atomic bigint,
  required_approvals smallint NOT NULL DEFAULT 1,
  approver_roles text[] NOT NULL DEFAULT ARRAY['OWNER','ADMIN','APPROVER']::text[],
  exclude_preparer boolean NOT NULL DEFAULT false,
  created_by_membership_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,id),
  UNIQUE(organization_id,min_amount_atomic),
  CHECK(min_amount_atomic>=0),
  CHECK(max_amount_atomic IS NULL OR max_amount_atomic>min_amount_atomic),
  CHECK(required_approvals BETWEEN 1 AND 10),
  CHECK(cardinality(approver_roles)>0),
  CHECK(approver_roles <@ ARRAY['OWNER','ADMIN','APPROVER']::text[]),
  FOREIGN KEY(organization_id,created_by_membership_id) REFERENCES opes.organization_memberships(organization_id,id)
);

CREATE TABLE opes.payment_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT',
  total_amount_atomic bigint NOT NULL,
  asset_symbol text NOT NULL DEFAULT 'USDC',
  route_environment text NOT NULL,
  route_chain_id integer NOT NULL,
  required_approvals smallint NOT NULL DEFAULT 1,
  approver_roles text[] NOT NULL DEFAULT ARRAY['OWNER','ADMIN','APPROVER']::text[],
  exclude_preparer boolean NOT NULL DEFAULT false,
  approval_rule_id uuid,
  prepared_by_membership_id uuid NOT NULL,
  submitted_at timestamptz,
  approved_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,id),
  CHECK(status IN ('DRAFT','PENDING_APPROVAL','APPROVED','EXECUTING','QUEUED','PARTIAL','CANCELLED')),
  CHECK(total_amount_atomic>0),
  CHECK(required_approvals BETWEEN 1 AND 10),
  CHECK(cardinality(approver_roles)>0),
  CHECK(approver_roles <@ ARRAY['OWNER','ADMIN','APPROVER']::text[]),
  FOREIGN KEY(organization_id,approval_rule_id) REFERENCES opes.payment_approval_rules(organization_id,id),
  FOREIGN KEY(organization_id,prepared_by_membership_id) REFERENCES opes.organization_memberships(organization_id,id)
);

CREATE TABLE opes.payment_run_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  run_id uuid NOT NULL,
  decision_id uuid NOT NULL,
  amount_atomic bigint NOT NULL,
  status text NOT NULL DEFAULT 'PENDING',
  execution_id uuid,
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,id),
  UNIQUE(organization_id,run_id,decision_id),
  CHECK(status IN ('PENDING','QUEUED','FAILED')),
  CHECK(amount_atomic>0),
  FOREIGN KEY(organization_id,run_id) REFERENCES opes.payment_runs(organization_id,id),
  FOREIGN KEY(organization_id,decision_id) REFERENCES opes.payment_decisions(organization_id,id)
);

CREATE TABLE opes.payment_run_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  run_id uuid NOT NULL,
  approver_membership_id uuid NOT NULL,
  role text NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,id),
  UNIQUE(organization_id,run_id,approver_membership_id),
  CHECK(role IN ('OWNER','ADMIN','APPROVER')),
  FOREIGN KEY(organization_id,run_id) REFERENCES opes.payment_runs(organization_id,id),
  FOREIGN KEY(organization_id,approver_membership_id) REFERENCES opes.organization_memberships(organization_id,id)
);

CREATE INDEX payment_runs_organization_status_idx
  ON opes.payment_runs(organization_id,status,created_at DESC);
CREATE INDEX payment_run_items_run_idx
  ON opes.payment_run_items(organization_id,run_id);
CREATE INDEX payment_run_approvals_run_idx
  ON opes.payment_run_approvals(organization_id,run_id);

ALTER TABLE opes.payment_approval_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE opes.payment_approval_rules FORCE ROW LEVEL SECURITY;
ALTER TABLE opes.payment_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE opes.payment_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE opes.payment_run_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE opes.payment_run_items FORCE ROW LEVEL SECURITY;
ALTER TABLE opes.payment_run_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE opes.payment_run_approvals FORCE ROW LEVEL SECURITY;

CREATE POLICY payment_approval_rules_tenant_isolation ON opes.payment_approval_rules
  USING (organization_id=opes.current_organization_id())
  WITH CHECK (organization_id=opes.current_organization_id());
CREATE POLICY payment_runs_tenant_isolation ON opes.payment_runs
  USING (organization_id=opes.current_organization_id())
  WITH CHECK (organization_id=opes.current_organization_id());
CREATE POLICY payment_run_items_tenant_isolation ON opes.payment_run_items
  USING (organization_id=opes.current_organization_id())
  WITH CHECK (organization_id=opes.current_organization_id());
CREATE POLICY payment_run_approvals_tenant_isolation ON opes.payment_run_approvals
  USING (organization_id=opes.current_organization_id())
  WITH CHECK (organization_id=opes.current_organization_id());

INSERT INTO opes.schema_migrations(version) VALUES('0048_payment_runs') ON CONFLICT DO NOTHING;
COMMIT;
