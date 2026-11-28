---
description: Audit Stripe billing integration for webhook verification, idempotency and entitlement sync
argument-hint: <billing module or webhook path>
profile: standard
---

# /stripe-check
Act as the ANVIL **payments-reviewer** agent and apply the **stripe-billing** skill to `$ARGUMENTS`. Verify webhook signature checks over raw bodies, idempotency keys, server-authoritative pricing and subscription state reconciliation.
