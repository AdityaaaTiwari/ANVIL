---
description: Control cloud spend systematically using mandatory cost-allocation tags, anomaly budgets, TTL cleanup, and dev/staging schedules
profile: standard
languages: aws, terraform, pulumi, kubernetes
tags: cloud, finops, cost, devops
---

# FinOps & cost governance

Use when organizing cloud accounts, Terraform/IaC defaults, billing alerts, or resource lifecycle cleanup policies.

## Visibility and budgets
- Enforce consistent cost-allocation tags (`env`, `service`, `owner`, `cost-center`) via IaC modules and cloud SCP/policy checks so untagged orphaned spend stays near zero.
- Set multi-tier budget alerts (50%, 80%, 100% actual + forecasted spend) plus automated cost-anomaly alerts routed to owning engineering Slack channels instead of discovering surprises on monthly invoices.

## Waste elimination
- Attach explicit retention policies / TTLs to S3/GCS objects, snapshots, container registries, and log groups (high-volume debug logs drive hidden storage + ingestion bills).
- Schedule non-production dev/preview databases, clusters, and sandboxes to scale down or pause outside working hours, and audit unattached EBS volumes, idle Load Balancers, and unassociated elastic IPs weekly.

## Verify
Run billing tag-coverage reports (`%` untagged cost), test budget alert webhooks, and verify cleanup policies never touch tagged production stateful resources.
