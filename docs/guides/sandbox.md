# ANVIL Sandbox Commands (`sandbox-*`)

> **Index:** [Documentation Index](../README.md) · [Security Model](../security-model.md) · [Policy as Code](../policy-as-code.md)

## What they do

ANVIL provides six diagnostic, policy, and lifecycle commands for containerized patch verification (used alongside [`anvil patch-verify`](review-and-patches.md)):

- `anvil sandbox-profiles` lists built-in hardening profiles (`balanced`, `hardened`, `rootless-required`).
- `anvil sandbox-status` probes Docker CLI availability, version, and rootless security options.
- `anvil sandbox-compliance` checks a target profile (and optional digest-pinned image) against Docker runtime capabilities.
- `anvil sandbox-policy-check` validates a fail-closed sandbox policy JSON file.
- `anvil sandbox-cleanup` inspects (dry-run) or removes (`--apply`) stopped containers labeled `com.anvil.managed=true`.
- `anvil sandbox-cleanup-history` prints recorded container cleanup audit entries.

## When to use them

- Before passing `--sandbox-image` / `--policy` to `anvil patch-verify`, run `anvil sandbox-status` and `anvil sandbox-compliance` to confirm whether Docker and rootless mode are available on your host.
- Use `anvil sandbox-policy-check POLICY.json` in CI to verify custom sandbox policies fail closed (`network: "none"`, `readOnlyRoot: true`, `dropAllCapabilities: true`, `noNewPrivileges: true`, `requireImageDigest: true`, `maxMemory <= 1g`, `maxCpus <= 2`).

## Examples (observed on this repository)

List built-in container hardening profiles:

```bash
node dist/cli.js sandbox-profiles
```

```text
balanced — Network-disabled container with read-only root and bounded resources.
  network=none, readOnlyRoot=true, dropAllCapabilities=true, noNewPrivileges=true
  memory=1g, cpus=2, processes=128, requireRootless=false
hardened — Balanced controls with mandatory rootless Docker detection.
  network=none, readOnlyRoot=true, dropAllCapabilities=true, noNewPrivileges=true
  memory=1g, cpus=2, processes=128, requireRootless=true
rootless-required — Explicit rootless-only execution profile.
  network=none, readOnlyRoot=true, dropAllCapabilities=true, noNewPrivileges=true
  memory=1g, cpus=2, processes=128, requireRootless=true
```

Check local Docker status and profile compliance (output when Docker daemon/CLI is unavailable in this environment):

```bash
node dist/cli.js sandbox-status
```

```text
# ANVIL Sandbox Runtime Status

- Runtime: docker
- Available: no
- Version: unknown
- Rootless: unknown
- Security options: unavailable

## Warnings
- Rootless status could not be determined.
- Runtime version output was empty.
- Docker probe exited with status 1.

This is a capability/status probe, not a security certification.
```

```bash
node dist/cli.js sandbox-compliance balanced
```

```text
# ANVIL Sandbox Compliance

- Profile: balanced
- Result: NON-COMPLIANT
- Generated: 2026-11-29T04:29:35.485Z

- [FAIL] Immutable image reference: Image reference is not digest-pinned.
- [PASS] Network isolation: ANVIL configures --network=none.
- [PASS] Read-only container root: ANVIL configures --read-only.
- [PASS] Linux capabilities: ANVIL configures --cap-drop=ALL.
- [PASS] Privilege escalation: ANVIL configures no-new-privileges.
- [PASS] Resource limits: ANVIL configures memory, CPU and PID limits.
- [FAIL] Container runtime available: Container runtime availability was not confirmed.
- [WARNING] Rootless runtime: Rootless status is unknown.
```

Check sandbox cleanup history and policy validation usage:

```bash
node dist/cli.js sandbox-cleanup-history .
```

```text
# ANVIL Sandbox Cleanup History

No cleanup runs recorded yet.
```

## Commands and flags

| Command | Positional / Flags | Notes |
|---|---|---|
| `anvil sandbox-profiles [NAME]` | — | Print one profile or all three built-in profiles (`balanced`, `hardened`, `rootless-required`) |
| `anvil sandbox-status` | — | Runs `docker --version` and `docker info --format {{json .SecurityOptions}}`; exits `1` if Docker fails |
| `anvil sandbox-compliance [PROFILE] [IMAGE@sha256:DIGEST]` | — | Defaults profile to `balanced`; exits `1` when result is `non-compliant` |
| `anvil sandbox-policy-check POLICY.json` | — | Validates policy JSON schema and fail-closed invariants; exits `1` on errors |
| `anvil sandbox-cleanup [--apply]` | `--apply` | Lists stopped `com.anvil.managed=true` containers; deletes only when `--apply` is passed and logs audit entry |
| `anvil sandbox-cleanup-history [PATH]` | — | Shows past cleanup runs recorded under `.anvil/` |

## Limitations

- Probes **Docker** specifically (`docker` binary with 15-second timeout and 4096-byte probe buffer limit); without a reachable Docker daemon, `sandbox-status` and `sandbox-compliance` exit `1`.
- Custom policy validation refuses relaxing isolation (`network` must remain `"none"`, `readOnlyRoot`, `dropAllCapabilities`, `noNewPrivileges`, `requireImageDigest` must be `true`, memory capped at `1g`, CPUs `<= 2`).
- `sandbox-cleanup` only targets stopped containers labeled `com.anvil.managed=true`.
