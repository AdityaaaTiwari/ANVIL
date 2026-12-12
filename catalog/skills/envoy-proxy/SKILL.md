---
description: Configure Envoy proxy listeners, clusters, timeouts, retries, circuit breakers, and health checks reliably
profile: standard
languages: envoy
tags: envoy, proxy, networking, devops
---

# Envoy proxy

Use when editing static or xDS Envoy proxy configurations for ingress, service mesh, or edge routing.

## Listeners and clusters
- Set explicit route `timeout` and retry policies (`retry_on: connect-failure,reset`, bounded `num_retries`, and `per_try_timeout`) so retries never exceed caller deadlines.
- Bound retries with `retry_budget` or `circuit_breakers` (`max_requests`, `max_pending_requests`, `max_retries`) to prevent retry storms during brownouts.
- Configure `outlier_detection` plus active `health_checks` on upstream clusters so unhealthy endpoints eject promptly.

## Security and observability
- Terminate TLS on listeners with strong cipher suites, ALPN (`h2`, `http/1.1`), and strict header sanitization (`xff_num_trusted_hops`).
- Restrict the Envoy admin interface (`admin`) to loopback/internal access only—never expose it publicly.

## Verify
Run `envoy --mode validate -c envoy.yaml`, test routing and retry bounds under upstream fault injection, and verify admin endpoints stay private.
