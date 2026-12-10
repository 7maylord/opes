BEGIN;

ALTER TABLE opes.accounting_connector_bindings
  DROP CONSTRAINT IF EXISTS accounting_connector_provider_check;

ALTER TABLE opes.accounting_connector_bindings
  ADD CONSTRAINT accounting_connector_provider_check CHECK (
    provider IN ('ODOO', 'ERPNEXT', 'QUICKBOOKS', 'XERO')
  );

ALTER TABLE opes.intake_envelopes
  DROP CONSTRAINT IF EXISTS intake_envelopes_source_type_check;

ALTER TABLE opes.intake_envelopes
  ADD CONSTRAINT intake_envelopes_source_type_check CHECK (
    source_type IN (
      'MANUAL_UPLOAD', 'EMAIL', 'VENDOR_PORTAL', 'WATCHED_BUCKET',
      'ODOO', 'ERPNEXT', 'QUICKBOOKS', 'XERO'
    )
  );

INSERT INTO opes.schema_migrations(version)
VALUES('0054_quickbooks_xero_connectors')
ON CONFLICT DO NOTHING;
COMMIT;
