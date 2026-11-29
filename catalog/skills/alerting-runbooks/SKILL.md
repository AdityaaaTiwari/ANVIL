---
description: Eliminate alert fatigue with symptom-based paging rules, clear thresholds, linked runbooks, and actionable diagnostics
profile: standard
tags: observability, sre, operations, reliability
---

# Alerting & runbooks

Use when creating, auditing, or cleaning up production PagerDuty/Opsgenie/Slack monitors and on-call runbooks.

## High-signal alert design
- Page only on immediate or imminent user-facing symptoms requiring human intervention; route non-urgent warnings (approaching quotas, single-pod restarts handled by Kubernetes) to tickets or low-noise channels.
- Attach severity labels, affected service ownership, dashboard links, and exact runbook URLs directly inside alert annotations.
- Add explicit `for` durations (sustained breaches over 2–5 minutes) and inhibition rules so a database outage does not also page 15 downstream microservice owners simultaneously.

## Runbook quality
- Keep every runbook action-oriented: `Symptoms`, `Impact`, `Immediate Triage Commands` (copy-pastable read-only queries), `Safe Mitigations` (rollback, scale, flag off), and `Escalation Path`.
- Review and delete or tune noisy alerts during weekly on-call handoffs; every unactionable page degrades responder trust.

## Verify
Walk through newly added alert rules during alert-handoff or synthetic trigger drills to confirm payloads render links and triage queries cleanly.
