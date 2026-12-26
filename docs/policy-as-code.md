# ANVIL Policy as Code

ANVIL allows teams to declare governance rules, sandbox execution limits, and CI security thresholds directly in version-controlled JSON policy files.

---

## Configuration Location

By default, ANVIL looks for a policy file at:
```text
.anvil/policy.json
```
You can also pass a custom policy path using the `--policy` flag:
```bash
anvil gate . --policy configs/ci-policy.json
```

---

## Branch policy precedence

With a resolved branch base, `anvil check` and `anvil gate --since REF` read both versions of `.anvil/policy.json`. Missing files use defaults. An invalid or unreadable base policy stops the gate.

The stricter mode wins for integrity and safeguards. The lower value wins for `maxCritical`, `maxHigh`, `maxMedium` and `minConfidence`, since a lower confidence cutoff includes more findings. Either policy can require `failOnSecrets`. Only shared entries in `proofs.allowHoles`, `proofs.trustedPaths` and `safeguards.allow` take effect. New issue-linked skip or inline suppression permissions also wait for merge.

Weakening an existing policy produces high findings. A new policy looser than defaults produces medium findings. ANVIL reports added entries in changed baseline and suppression JSON files under `.anvil/`. Only fingerprints present on both sides of a selected project baseline suppress findings.

The caller can override automatic policy comparison with `--policy FILE` or `--policy-ref REF`. A `FILE` that already exists in the base is still compared with its base version, so a branch cannot weaken it. The Action accepts an explicit `policy-file` input. Leave it empty and set `since` for normal branch comparison.

## Schema Reference

The schema is defined in [docs/anvil-policy.schema.json](anvil-policy.schema.json).

```json
{
  "version": 1,
  "integrity": "block",
  "allowIssueLinkedSkips": false,
  "security": {
    "maxCritical": 0,
    "maxHigh": 0,
    "maxMedium": 5,
    "failOnSecrets": true
  },
  "quality": {
    "maxReviewHigh": 0,
    "requireCleanGit": false,
    "allowInlineSuppressions": true,
    "requireSuppressionReason": false
  },
  "sandbox": {
    "required": false,
    "disallowedTools": ["curl", "wget", "rm"],
    "profile": "balanced",
    "requireRootless": false,
    "maxMemory": "512m",
    "maxCpus": 1.0,
    "maxProcesses": 128
  }
}
```

---

## Policy Fields

| Section | Key | Type | Default | Description |
|---|---|---|---|---|
| **top-level** | `integrity` | string or object | `"block"` | Use `block`, `warn` or `off`, or set `mode` alongside optional `proofs` and `safeguards` objects. |
| **integrity.safeguards** | `mode` | string | `"block"` | Use `block`, `warn` or `off` for [safeguard findings](safeguard-integrity.md). |
| **integrity.safeguards** | `allow` | string array | `[]` | Omit safeguard findings on matching repository-relative paths, for example `["examples/**"]`. |
| **top-level** | `allowIssueLinkedSkips` | `boolean` | `false` *(added in 2.4.0)* | When `true`, allows skipped tests annotated with an explicit issue link or ticket ID (e.g. `@Disabled("https://github.com/org/repo/issues/42")`, `[Ignore("PROJ-123")]`, or `#[ignore = "#123"]`) in diff-scoped integrity checks and agent stop hooks. Skips without a tracking reference remain flagged. |
| **security** | `maxCritical` | `number` | `0` | Maximum critical findings allowed before gate exits 1. |
| **security** | `maxHigh` | `number` | `0` | Maximum high-severity findings allowed. |
| **security** | `maxMedium` | `number` | `10` | Maximum medium-severity findings allowed. |
| **security** | `failOnSecrets` | `boolean` | `true` | If true, fails gate if any API key or secret token is found (`category: "secret"`). |
| **quality** | `maxReviewHigh` | `number` | `0` | Maximum high-risk static review findings (e.g., `eval`). |
| **quality** | `requireCleanGit` | `boolean` | `false` | Require a clean working tree without uncommitted changes. |
| **quality** | `allowInlineSuppressions` | `boolean` | `true` | If false, immediately fails gate if any inline suppression comments (`anvil-disable-*`) are detected. |
| **quality** | `requireSuppressionReason` | `boolean` | `false` | If true, fails gate if any inline suppression lacks an explicit justification reason (e.g. `-- reason`). |
| **sandbox** | `required` | `boolean` | `false` | Require container sandbox execution for agent runs. |
| **sandbox** | `disallowedTools` | `string[]` | `[]` | Prohibited CLI utilities (e.g. `rm`, `curl`). Matched against `package.json` scripts and execution snippets using exact command boundaries. |
| **sandbox** | `profile` | `string` | `"balanced"` | Container sandbox profile (`balanced`, `hardened`, `rootless-required`). *(Advisory in static code gate; enforced in dynamic container verification)* |
| **sandbox** | `requireRootless` | `boolean` | `false` | Require rootless container daemon. *(Advisory in static code gate; enforced in dynamic container verification)* |
| **sandbox** | `maxMemory` | `string` | `"512m"` | Memory ceiling for containerized verification scripts. *(Advisory in static code gate; enforced in dynamic container verification)* |
| **sandbox** | `maxCpus` | `number` | `1.0` | CPU quota for container verification. *(Advisory in static code gate; enforced in dynamic container verification)* |
| **sandbox** | `maxProcesses` | `number` | `128` | Process limit for container verification. *(Advisory in static code gate; enforced in dynamic container verification)* |

> [!NOTE] Scope and Operational Boundaries of `sandbox.disallowedTools`
> `sandbox.disallowedTools` performs static heuristic inspection specifically on:
> 1. **`package.json` script definitions** (e.g., verifying `npm test` or `npm run build` do not execute prohibited tools such as `curl` or `nc`).
> 2. **Active code review finding snippets** (e.g., catching code containing dynamic tool invocations).
>
> It does NOT parse Makefiles, standalone shell scripts (`.sh`), Dockerfiles, or CI workflow YAML files. For deep runtime execution isolation and mandatory resource constraints, use containerized sandbox verification (`anvil verify`).

### Opting Into Issue-Linked Skips (`allowIssueLinkedSkips`)

Added in ANVIL 2.4.0: repositories that track temporary skips with issue URLs or ticket IDs in annotations (`@Disabled("https://...")`, `[Fact(Skip = "PROJ-42")]`, `[Ignore("#123")]`, `#[ignore = "#123"]`) can permit them explicitly in `.anvil/policy.json`:

```json
{
  "version": 1,
  "integrity": "block",
  "allowIssueLinkedSkips": true
}
```

Unlinked skips such as `@Disabled("flaky")` or `it.skip(...)` still block with `ANVIL-INTEGRITY`.
