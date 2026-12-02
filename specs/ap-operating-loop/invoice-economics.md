# Invoice economics: currency, partials, offsets, and terms

Priority: P2
Status: specified; not implemented
Related: `payable_obligations`, `payable_obligation_versions`, credit notes, payments

## Problem

The invoice model currently accepts USDC as the invoice currency. Real vendor
invoices use USD, EUR, GBP, or local currency and often include partial payment,
credit notes, retainage, deposits, early-payment discounts, and one transfer
covering multiple invoices. Treating every invoice as a single full USDC payment
does not match normal AP work.

## Target behavior

- Store the invoice currency independently from the settlement asset.
- Capture an explicit FX quote and rate snapshot at approval and at execution.
- Support partial payments and remaining balances.
- Apply credit notes and offsets against specific invoices.
- Support retainage and deposits with release conditions.
- Model early-payment discount terms and expiration.
- Allocate one transfer across multiple invoices with an auditable split.
- Keep vendor settlement, FX, fees, and ledger entries separate.

## Data model

Extend payable obligations with:

- invoice currency, amount, and decimals;
- FX quote id, rate, source, and expiry;
- payment terms and discount deadline;
- retainage/deposit amount and release state;
- paid, credited, and remaining amounts;
- status transitions for partially paid and closed obligations.

Add allocation records linking a payment execution or fiat payout to one or more
obligations, with amount, currency, FX snapshot, and discount/credit applied.

Add credit-note applications with explicit target invoice and remaining balance.

## Rules

- An obligation cannot be overpaid across successful allocations.
- A payment allocation and its FX snapshot are immutable after execution.
- A credit note cannot be applied twice.
- Discounts require approval within their validity window.
- Retainage release requires its own approval and evidence.
- Partial payment leaves the obligation open with an exact remaining balance.
- One transfer can settle multiple obligations only when the allocation total
  and fees reconcile to the transfer amount.

## API and UI

- create obligations in any supported invoice currency;
- preview FX, fees, and settlement amount;
- apply credit notes and offsets;
- pay partial amounts;
- select multiple invoices for one transfer;
- track retainage and deposits;
- show paid, credited, remaining, and discount state.

## Acceptance criteria

- A USD, EUR, or GBP invoice can be approved and paid with an explicit FX
  snapshot.
- Partial payments update the remaining balance without losing audit lineage.
- Credit notes and offsets reduce the payable exactly once.
- One transfer can be allocated across multiple invoices and reconciled.
- Early-payment discounts and retainage follow their configured rules.

## Open questions

- Which currencies and FX sources launch first.
- Whether invoice-level currency is required for crypto-native vendors.
- How to handle FX movement between approval and execution.
- Whether retainage is modeled per invoice line or per obligation.
