---
description: Validate system resilience safely using steady-state hypotheses, controlled fault injection, blast-radius guards, and game days
profile: standard
tags: reliability, testing, operations, distributed-systems
---

# Chaos testing

Use when running failure injection experiments or automated resilience checks in staging or production game days.

## Hypothesis and safety bounds
- Define measurable steady-state metrics (error rate, p99 latency, queue lag) and strict automated abort thresholds before injecting any fault.
- Start with minimal blast radius (single canary pod, synthetic tenant, or non-production staging traffic) before widening scope.
- Never inject destructive faults (disk corruption, unbacked deletes) without verified rollback and instant stop controls.

## High-value failure scenarios
- Test realistic incidents: primary/replica failover, dependency latency spikes, packet drops, DNS/TLS expiry simulation, and worker OOM/SIGTERM kills.
- Run experiments only during staffed working hours with on-call awareness and observable dashboards open.

## Verify
Record steady-state deviation, verify alerts and circuit breakers fired within SLO thresholds, and turn uncovered gaps into tracked engineering fixes.
