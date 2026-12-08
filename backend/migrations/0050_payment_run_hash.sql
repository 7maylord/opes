BEGIN;

ALTER TABLE opes.payment_runs
  ADD COLUMN run_hash text;

ALTER TABLE opes.payment_runs
  ADD CONSTRAINT payment_runs_run_hash_check CHECK (
    run_hash IS NULL OR run_hash ~ '^0x[0-9a-f]{64}$'
  );

ALTER TABLE opes.payment_run_items
  ADD COLUMN decision_version integer,
  ADD COLUMN source_version_id uuid,
  ADD COLUMN destination_address text,
  ADD COLUMN context_hash text,
  ADD COLUMN policy_snapshot_hash text,
  ADD COLUMN decision_expires_at timestamptz;

UPDATE opes.payment_run_items item
   SET decision_version=decision.decision_version,
       source_version_id=decision.source_version_id,
       destination_address=decision.destination_address,
       context_hash=decision.context_hash,
       policy_snapshot_hash=decision.policy_snapshot_hash,
       decision_expires_at=decision.expires_at
  FROM opes.payment_decisions decision
 WHERE decision.organization_id=item.organization_id
   AND decision.id=item.decision_id;

ALTER TABLE opes.payment_run_items
  ALTER COLUMN decision_version SET NOT NULL,
  ALTER COLUMN source_version_id SET NOT NULL,
  ALTER COLUMN destination_address SET NOT NULL,
  ALTER COLUMN context_hash SET NOT NULL,
  ALTER COLUMN policy_snapshot_hash SET NOT NULL,
  ALTER COLUMN decision_expires_at SET NOT NULL;

ALTER TABLE opes.payment_run_items
  ADD CONSTRAINT payment_run_items_context_hash_check CHECK (
    context_hash ~ '^[0-9a-f]{64}$'
  ),
  ADD CONSTRAINT payment_run_items_policy_snapshot_hash_check CHECK (
    policy_snapshot_hash ~ '^[0-9a-f]{64}$'
  );

INSERT INTO opes.schema_migrations(version)
VALUES('0050_payment_run_hash')
ON CONFLICT DO NOTHING;
COMMIT;
