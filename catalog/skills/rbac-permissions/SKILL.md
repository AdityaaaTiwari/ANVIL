---
description: Enforce least-privilege RBAC and object-level authorization consistently on every API endpoint and background action
profile: standard
tags: auth, security, backend, architecture
---

# RBAC permissions

Use when implementing user roles, permission scopes, admin routes, or team/workspace access control.

## Server-side enforcement
- Deny by default on all routes and mutations; check permissions explicitly against server-side session/membership state rather than hiding UI buttons alone.
- Enforce both role/action permission (`project:write`) AND resource ownership/tenant scope (`IDOR` protection) in the same centralized authorization guard or repository query.
- Avoid raw string comparisons scattered in controllers; use typed permission constants and shared policy helpers covered by unit tests.

## Role safety and auditing
- Prevent privilege escalation: callers must never assign roles higher than their own permissions or mutate role fields via mass-assignment DTOs.
- Record an immutable audit entry (actor, target, old role, new role, timestamp) on every permission, role, or ownership change.

## Verify
Write negative tests (`403` / `404`) for unauthenticated users, lower-role members, privilege escalation payloads, and cross-account object IDs on every endpoint.
