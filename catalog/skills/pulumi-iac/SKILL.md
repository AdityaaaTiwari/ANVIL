---
description: Build maintainable Pulumi IaC stacks using strongly typed ComponentResources, encrypted secrets, and stack policies
profile: standard
languages: pulumi
tags: pulumi, iac, infrastructure, cloud
---

# Pulumi IaC

Use when writing or refactoring Pulumi infrastructure code in TypeScript, Python, or Go.

## Stack and resource design
- Encapsulate multi-resource patterns in `pulumi.ComponentResource` subclasses with explicit parent options (`{ parent: this }`) and clean typed inputs/outputs.
- Store credentials with `config.requireSecret(...)` so sensitive values stay encrypted in stack state rather than passing plaintext strings.
- Derive resource names safely or rely on Pulumi auto-naming (`omit` explicit fixed names where zero-downtime replacement is required).

## Operations and drift safety
- Keep shared outputs explicit via `StackReference` with tight contract boundaries instead of sprawling monolith stacks.
- Use `protect: true` on stateful databases, buckets, and KMS keys so accidental deletes fail loudly during `pulumi preview`.

## Verify
Run unit tests with `pulumi.runtime.setMocks`, typechecks, `pulumi preview --diff` cleanly before `pulumi up`, and CrossGuard policies if configured.
