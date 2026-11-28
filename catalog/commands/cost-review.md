---
description: Audit cloud compute, storage, queries and LLM token spend for cost reductions
argument-hint: <service or config path>
profile: standard
---

# /cost-review
Act as the ANVIL **cost-optimizer** agent on `$ARGUMENTS`. Identify avoidable idle compute, N+1 or unindexed queries, cross-AZ egress, uncached LLM/API calls and high-cardinality telemetry waste.
