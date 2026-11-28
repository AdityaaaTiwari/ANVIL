---
description: Author reliable Kubernetes workloads with probes, resource bounds, security contexts, and Kustomize overlays
profile: standard
tags: kubernetes, devops, containers, infrastructure
---

# Kubernetes manifests

Use when writing or reviewing raw YAML manifests or Kustomize overlays for Kubernetes.

## Reliability and scheduling
- Pin explicit image tags or immutable digests (`:v1.4.2@sha256:...`), never `:latest`.
- Define both `requests` and `limits` (avoid unbounded memory), and configure distinct `startupProbe`, `readinessProbe`, and `livenessProbe` endpoints.
- Add `PodDisruptionBudget` and `topologySpreadConstraints` (or pod anti-affinity) for multi-replica services before cluster upgrades.

## Security defaults
- Set `runAsNonRoot: true`, `allowPrivilegeEscalation: false`, `readOnlyRootFilesystem: true`, and `capabilities.drop: ["ALL"]` on containers.
- Restrict east-west traffic with default-deny `NetworkPolicy` manifests plus explicit ingress/egress allow rules.
- Keep environment differences in Kustomize `overlays/` while sharing tested YAML in `base/`.

## Verify
Run `kubectl kustomize` and `kubectl apply --dry-run=server` (or `kubeconform -strict`) before applying changes.
