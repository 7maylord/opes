BEGIN;

ALTER TABLE opes.accounting_settlement_writebacks
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN last_attempt_at timestamptz,
  ADD COLUMN duplicate_resolved_at timestamptz,
  ADD COLUMN duplicate_resolution_note text;

ALTER TABLE opes.accounting_settlement_writebacks
  ADD CONSTRAINT accounting_writeback_attempt_count_check CHECK (
    attempt_count >= 0
  );

ALTER TABLE opes.accounting_settlement_writebacks
  ADD CONSTRAINT accounting_writeback_duplicate_resolution_check CHECK (
    (duplicate_resolved_at IS NULL AND duplicate_resolution_note IS NULL)
    OR (
      duplicate_resolved_at IS NOT NULL
      AND duplicate_resolution_note IS NOT NULL
      AND length(duplicate_resolution_note) BETWEEN 3 AND 500
    )
  );

CREATE INDEX accounting_writeback_recovery_idx
  ON opes.accounting_settlement_writebacks (
    organization_id, connector_id, status, created_at DESC
  );

CREATE TABLE opes.accounting_settlement_writeback_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  writeback_id uuid NOT NULL,
  attempt_number integer NOT NULL CHECK (attempt_number > 0),
  status text NOT NULL,
  idempotency_key text NOT NULL,
  provider_reference text,
  failure_reason text,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT accounting_writeback_attempt_status_check CHECK (
    status IN ('STARTED', 'COMPLETED', 'FAILED')
  ),
  UNIQUE (organization_id, writeback_id, attempt_number),
  FOREIGN KEY (organization_id, writeback_id)
    REFERENCES opes.accounting_settlement_writebacks (organization_id, id)
);

CREATE INDEX accounting_writeback_attempts_lookup_idx
  ON opes.accounting_settlement_writeback_attempts (
    organization_id, writeback_id, attempt_number DESC
  );

ALTER TABLE opes.accounting_settlement_writeback_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE opes.accounting_settlement_writeback_attempts FORCE ROW LEVEL SECURITY;

CREATE POLICY accounting_writeback_attempts_tenant_isolation
  ON opes.accounting_settlement_writeback_attempts
  USING (organization_id = opes.current_organization_id())
  WITH CHECK (organization_id = opes.current_organization_id());
CREATE POLICY accounting_writeback_attempts_worker_access
  ON opes.accounting_settlement_writeback_attempts
  USING (current_setting('opes.worker', true) = 'true')
  WITH CHECK (current_setting('opes.worker', true) = 'true');

INSERT INTO opes.schema_migrations (version)
VALUES ('0055_accounting_writeback_recovery')
ON CONFLICT (version) DO NOTHING;

COMMIT;
