# Fiat payout and off-ramp

Priority: P1
Status: specified; not implemented
Related: payment execution, payment reconciliation, ledger, vendor payout destinations

## Problem

OPES currently requires vendors to accept USDC on a supported chain. Most
ordinary vendors require ACH, SEPA, wire, or local bank transfer. This limits
adoption to crypto-native suppliers.

The goal is not to replace the on-chain treasury. The goal is to let the
business fund in USDC internally while a regulated payout partner delivers
fiat to the vendor.

## Target behavior

1. The business selects a vendor fiat destination and payout rail.
2. OPES requests an FX quote with fees, rate, expiry, and settlement estimate.
3. The run approval hash covers the quote and the fiat destination.
4. OPES sends USDC to the regulated payout partner.
5. The partner converts and delivers fiat to the vendor bank account.
6. OPES records the partner payout reference, bank settlement reference, actual
   fees, and final FX rate separately.
7. A payment is not considered vendor-settled when USDC reaches the off-ramp.
   Settlement occurs only when the partner confirms the vendor bank transfer.

## Data model

Add provider-neutral records for:

- fiat payout destinations and masked bank-account details;
- quotes with rate, fees, expiry, and provider;
- payout orders with amount, currency, rail, and idempotency key;
- provider transfers and webhook events;
- bank settlement confirmations;
- FX gain/loss and fee ledger entries;
- reconciliation status linking the payment execution, payout order, and bank
  settlement.

No provider-specific field should be required in core payment decisions.

## State machine

```text
QUOTED -> APPROVED -> FUNDING -> FUNDED -> PAYOUT_SUBMITTED
       -> FIAT_SETTLED | FAILED | RETURNED
```

`FUNDED` means the partner received USDC. `FIAT_SETTLED` means the vendor bank
received the expected amount.

## Controls

- Quote expiry and re-quote before execution.
- Provider and rail eligibility checks.
- Sanctions, KYC, and payout-partner status checks.
- Duplicate payout detection using vendor, amount, currency, and destination.
- Explicit handling for returned, reversed, and partially settled payouts.
- Never post vendor settlement to the ledger on off-ramp funding alone.
- Preserve provider webhook idempotency and reconciliation evidence.

## API and UI

- choose fiat rail and destination during payment planning;
- quote and preview FX/fees before approval;
- show funding, provider, and bank settlement status separately;
- exception queue for failed or returned payouts;
- reconciliation view linking on-chain funding to bank settlement;
- remittance advice generated from the final fiat settlement.

## Acceptance criteria

- A vendor can be paid in fiat without exposing stablecoin handling to them.
- The approved amount, quote, fees, and destination are immutable after
  approval.
- USDC funding is not reported as vendor settlement.
- Failed or returned payouts are visible and reconcilable.
- The ledger separates funding, FX, fees, and vendor settlement.

## Open questions

- Which payout partners and corridors launch first.
- Whether OPES or the partner owns vendor KYC and sanctions screening.
- How to handle partner insolvency or delayed settlement.
- Whether the business can fund fiat payouts directly without an internal USDC
  conversion step.
