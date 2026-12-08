BEGIN;

CREATE TABLE opes.vendor_payout_change_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  vendor_id uuid NOT NULL,
  previous_address_id uuid,
  new_address_id uuid NOT NULL,
  requested_by_membership_id uuid,
  requested_by_vendor_portal_access_id uuid,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING_VERIFICATION',
  callback_verified boolean NOT NULL DEFAULT false,
  known_contact_verified boolean NOT NULL DEFAULT false,
  signed_confirmation boolean NOT NULL DEFAULT false,
  verification_notes text,
  verified_by_membership_id uuid,
  verified_at timestamptz,
  cooling_off_hours smallint NOT NULL DEFAULT 48,
  cooling_off_until timestamptz,
  approved_at timestamptz,
  rejected_reason text,
  rejected_by_membership_id uuid,
  rejected_at timestamptz,
  activated_by_membership_id uuid,
  activated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,id),
  UNIQUE(organization_id,new_address_id),
  CHECK(status IN (
    'PENDING_VERIFICATION','PENDING_APPROVAL','COOLING_OFF','ACTIVATED','REJECTED'
  )),
  CHECK(length(reason) BETWEEN 3 AND 500),
  CHECK(cooling_off_hours BETWEEN 1 AND 168),
  CHECK(verification_notes IS NULL OR length(verification_notes)<=2000),
  CHECK(rejected_reason IS NULL OR length(rejected_reason) BETWEEN 3 AND 500),
  FOREIGN KEY(organization_id,vendor_id) REFERENCES opes.vendors(organization_id,id),
  FOREIGN KEY(organization_id,previous_address_id)
    REFERENCES opes.vendor_payout_addresses(organization_id,id),
  FOREIGN KEY(organization_id,new_address_id)
    REFERENCES opes.vendor_payout_addresses(organization_id,id),
  FOREIGN KEY(organization_id,requested_by_membership_id)
    REFERENCES opes.organization_memberships(organization_id,id),
  FOREIGN KEY(organization_id,requested_by_vendor_portal_access_id)
    REFERENCES opes.vendor_portal_accesses(organization_id,id),
  FOREIGN KEY(organization_id,verified_by_membership_id)
    REFERENCES opes.organization_memberships(organization_id,id),
  FOREIGN KEY(organization_id,rejected_by_membership_id)
    REFERENCES opes.organization_memberships(organization_id,id),
  FOREIGN KEY(organization_id,activated_by_membership_id)
    REFERENCES opes.organization_memberships(organization_id,id)
);

CREATE TABLE opes.vendor_payout_change_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  request_id uuid NOT NULL,
  approver_membership_id uuid NOT NULL,
  role text NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,id),
  UNIQUE(organization_id,request_id,approver_membership_id),
  CHECK(role IN ('OWNER','ADMIN','APPROVER')),
  FOREIGN KEY(organization_id,request_id)
    REFERENCES opes.vendor_payout_change_requests(organization_id,id),
  FOREIGN KEY(organization_id,approver_membership_id)
    REFERENCES opes.organization_memberships(organization_id,id)
);

CREATE INDEX vendor_payout_change_requests_status_idx
  ON opes.vendor_payout_change_requests(organization_id,status,created_at DESC);
CREATE INDEX vendor_payout_change_approvals_request_idx
  ON opes.vendor_payout_change_approvals(organization_id,request_id);

ALTER TABLE opes.vendor_payout_change_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE opes.vendor_payout_change_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE opes.vendor_payout_change_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE opes.vendor_payout_change_approvals FORCE ROW LEVEL SECURITY;

CREATE POLICY vendor_payout_change_requests_tenant_isolation
  ON opes.vendor_payout_change_requests
  USING (organization_id=opes.current_organization_id())
  WITH CHECK (organization_id=opes.current_organization_id());
CREATE POLICY vendor_payout_change_approvals_tenant_isolation
  ON opes.vendor_payout_change_approvals
  USING (organization_id=opes.current_organization_id())
  WITH CHECK (organization_id=opes.current_organization_id());

INSERT INTO opes.vendor_payout_change_requests(
  organization_id,vendor_id,previous_address_id,new_address_id,
  requested_by_membership_id,reason,status
)
SELECT address.organization_id,address.vendor_id,address.replaces_address_id,address.id,
  address.created_by_membership_id,'Backfilled replacement payout address request',
  'PENDING_VERIFICATION'
FROM opes.vendor_payout_addresses address
WHERE address.replaces_address_id IS NOT NULL
  AND address.status='PENDING_REVIEW'
ON CONFLICT(organization_id,new_address_id) DO NOTHING;

INSERT INTO opes.schema_migrations(version) VALUES('0049_payout_change_dual_control')
ON CONFLICT DO NOTHING;
COMMIT;
