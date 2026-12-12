---
description: Expose reliable Prometheus metrics using proper metric types, bounded label cardinality, and protected endpoints
profile: standard
languages: prometheus
tags: observability, metrics, monitoring, backend
---

# Prometheus metrics

Use when instrumenting HTTP servers, workers, or databases with Prometheus counters, gauges, and histograms.

## Metric types and cardinality
- Choose the right type cleanly: monotonically increasing totals as `_total` `Counter`s (`http_requests_total`), point-in-time values as `Gauge`s, and request durations as `Histogram`s with domain-appropriate unit buckets (`_seconds`).
- Never put unbounded values (`userId`, `requestId`, `email`, raw URL path with IDs) into metric labels—high cardinality explodes TSDB memory across processes.
- Normalize route labels (`route="/users/:id"`, `method`, `status_class`) and register default process/runtime metrics cleanly.

## Exposition and alerts
- Serve `/metrics` on a separate internal management port or authenticated internal route so public users cannot scrape infrastructure metadata.
- Write `rate(...[5m])` alerts on non-zero failure denominators and handle absent metrics cleanly rather than triggering false-zero gaps.

## Verify
Scrape `/metrics` in integration tests to confirm Prometheus exposition format, bounded route labels across dynamic path IDs, and histogram bucket counts.
