# QuickBooks Online and Xero integration

Priority: P1
Status: OAuth refresh-token connection, inbound supplier/bill/purchase-order/receipt sync, settlement note writeback, attempt history, failed-writeback retry, and duplicate review implemented; AP aging, bank reconciliation, and month-end export remain
Related: existing accounting connector framework, ledger, reconciliation

## Problem

OPES has an accounting connector framework, but it currently supports Odoo and
ERPNext. Most small businesses run QuickBooks Online or Xero. Without native
sync, finance teams must manually re-enter suppliers, bills, payments, and
reconciliation results.

## Target behavior

QuickBooks Online and Xero become first-class accounting providers alongside
Odoo and ERPNext.

### Inbound sync

- suppliers/vendors;
- bills and bill lines;
- purchase orders and receipts where the provider supports them;
- currencies, tax codes, and due dates;
- provider record versions and deletion/void state.

### Outbound sync

- payment writeback with OPES transaction and payout references;
- credit notes and refunds;
- remittance references;
- month-end close export.

### Reconciliation

- AP aging report from OPES and provider data;
- bank statement import;
- matching of bank lines to payments, fees, FX, and returns;
- unresolved and duplicate match queue.

## Data model

Reuse the existing connector and import record model. Add:

- provider-specific external IDs and version tokens;
- sync cursors and incremental checkpoints;
- writeback attempts with idempotency keys;
- failed-sync exceptions with retry state;
- statement imports and normalized bank lines;
- reconciliation matches and unmatched reasons;
- duplicate-writeback detection and resolution.

Provider credentials and tokens must remain isolated in the connector secret
store.

## API and UI

- connect/disconnect QuickBooks Online and Xero;
- run and schedule imports;
- view sync health, last cursor, and failed records;
- inspect and retry failed writebacks;
- resolve duplicate writebacks;
- import bank statements and reconcile;
- download AP aging and month-end close exports.

## Controls

- Idempotent writebacks using a stable OPES payment reference.
- No silent overwrite of provider edits.
- Explicit conflict resolution when both systems changed a record.
- Provider rate limits, retry with backoff, and dead-letter visibility.
- Full audit trail for imported, mapped, written-back, and reconciled records.
- Never treat an accepted API call as bank settlement.

## Acceptance criteria

- A finance user can connect QuickBooks Online or Xero and import suppliers and
  bills without manual mapping for normal records.
- Confirmed OPES payments write back once and remain traceable.
- Failed syncs and duplicate writebacks are visible and retryable.
- AP aging and bank reconciliation can be completed without leaving OPES.
- Month-end export ties ledger, payments, and provider records together.

## Open questions

- Whether bill creation is bidirectional or OPES remains intake-first.
- Which bank-statement ingestion path launches first: provider feed, OFX/QIF
  upload, or direct bank aggregation.
- How much historical data to import on first connection.
