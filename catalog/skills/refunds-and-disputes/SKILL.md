---
description: Handle payment refunds, partial credits, chargeback disputes, and entitlement revocation accurately without duplicate payouts
profile: standard
languages: payments
tags: payments, operations, security, backend
---

# Refunds & disputes

Use when automating refund endpoints, partial order cancellations, or chargeback webhook workflows.

## Refund safety
- Track refunded amounts explicitly per order/line item inside a DB transaction so concurrent refund requests cannot exceed the captured payment total.
- Send unique idempotency keys per logical refund request and handle provider async settlement states cleanly (`pending`, `succeeded`, `failed`).
- Separate refundable store credits from card-network refunds explicitly in tax and ledger records.

## Disputes and chargebacks
- On `charge.dispute.created` webhooks, immediately flag the account, suspend unfulfilled physical/digital shipments or active API keys if warranted by policy, and notify operations.
- Store transaction IP, device/session audit logs, AVS/CVC match flags, and delivery proofs cleanly for bounded dispute-evidence submission deadlines.

## Verify
Test full and partial refunds, capped overpayment guards, duplicate refund API calls, and automated account quarantine on dispute webhooks.
