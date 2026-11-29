---
description: Define actionable SLIs, SLO error budgets, and multi-window burn-rate alerts tied to real user impact
profile: standard
tags: observability, sre, reliability, operations
---

# SLOs & error budgets

Use when establishing reliability targets, alerting rules, or launch/freeze policies for production services.

## Choosing SLIs and targets
- Measure what users actually feel (availability at edge/API gateway and end-to-end p95/p99 latency) rather than noisy internal CPU or pod restart counters alone.
- Exclude expected `4xx` client mistakes from server availability error ratios (`5xx` + timeouts / valid requests), while watching unexpected `4xx` spikes on a separate diagnostic dashboard.
- Pick realistic targets (`99.9%` vs `99.99%`) aligned with downstream dependency limits—never promise higher availability than uncached hard dependencies deliver.

## Error budgets and alerting
- Implement multi-window, multi-burn-rate alerts (for example fast burn paging over 1h/5m vs slow ticket alerts over 3d/6h) so transient blips do not wake on-call engineers unnecessarily.
- Tie exhausted error budgets explicitly to agreed engineering actions: prioritize reliability fixes and pause non-critical risky feature launches until budgets recover.

## Verify
Backtest burn-rate PromQL/monitoring expressions against synthetic downtime bursts and confirm paging thresholds fire within intended minutes without flapping.
