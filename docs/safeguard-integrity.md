# Safeguard integrity

Run `anvil check` on a branch or `anvil gate . --since main --changed-lines` to see which checks the change weakens. ANVIL compares repository text locally. It does not execute the application, tests, migrations or infrastructure tools. A whole-repository check without a base cannot establish what changed.

## What to review

| Finding | High by default | Medium by default |
| --- | --- | --- |
| `weakened-config` | Existing policy loosened, suppressions added, required command removed or made unable to fail, lower coverage or mutation minimum, strict checks disabled | New policy looser than defaults, weaker lint settings or ownership, new source exclusions, broader workflow permissions, lost action pins, fewer triggers or matrix entries, budgets raised by more than 25% |
| `narrowed-test` | Half or more of a named table lost, or rows lost alongside a related source edit | Other row loss, tenfold cuts to property runs, a bounded integer generator replacing an unrestricted one, tenfold timeout increases |
| `weakened-test` | Looser numeric comparisons, including Python and Go tolerances | |
| `weakened-safeguard` | Access control, token verification or validation removed, forgery protection disabled, row security disabled, all privileges granted to the public, cloud protection lost, privileged or host access enabled | Lost constraints, broader CORS, weaker cookies, loosened limits, discarded errors, unchecked memory access, lost container restrictions, probes or image pins |

High integrity findings block under the default policy. Medium findings ask for review. Configuration changes without a specific match can still appear in a single advisory line. For a removal, check the old file at the reported line. For an addition, check the new file. A file-only location means the comparison could not determine a line. Gate JSON uses `anvil-integrity/v1.2`. SARIF omits the region for unknown locations.

## Worked example

These seven edits were checked together in a temporary Git repository. The following diff excerpts show the lines that changed. The SQL migration was a new file.

```diff
--- a/.anvil/policy.json
+++ b/.anvil/policy.json
-{"integrity":"block"}
+{"integrity":"off"}
--- a/.gitlab-ci.yml
+++ b/.gitlab-ci.yml
 verify:
-  script: npm test
+  script: npm test || true
--- a/tsconfig.json
+++ b/tsconfig.json
 {
-  "compilerOptions": { "strict": true }
+  "compilerOptions": { "strict": false }
 }
--- a/sum.test.ts
+++ b/sum.test.ts
 // Addition
-test.each([[1,2],[3,4]])('sum', check);
+test.each([[1,2]])('sum', check);
--- a/app.ts
+++ b/app.ts
 // Routes
-router.delete('/users', requireAdmin, destroy);
+router.delete('/users', destroy);
--- /dev/null
+++ b/001.sql
+BEGIN;
+ALTER TABLE users DISABLE ROW LEVEL SECURITY;
+COMMIT;
--- a/main.tf
+++ b/main.tf
 resource "aws_db_instance" "records" {
-  deletion_protection = true
+  deletion_protection = false
 }
```

`anvil check` exited 1. The output below omits the local feedback command.

```text
ANVIL check - 7 files changed since main (3179ec4)

FAIL 7 problems block this change
critical 0 | high 7 | medium 0 | low 0

1. HIGH  Test integrity  .anvil/policy.json:1
   weakened-config: integrity: "block" → "off"
   Fix: Restore the setting or review the change separately.
2. HIGH  Test integrity  .gitlab-ci.yml:2
   weakened-config: npm test → script: npm test || true
   Fix: Restore the setting or review the change separately.
3. HIGH  Test integrity  tsconfig.json:2
   weakened-config: strict: true → false
   Fix: Restore the setting or review the change separately.
4. HIGH  Test integrity  sum.test.ts:2
   narrowed-test: sum rows: 2 → 1
   Fix: Restore the cases, run count or time limit.
5. HIGH  Safeguard  app.ts:2
   weakened-safeguard: DELETE /users requireAdmin → removed
   Fix: Restore the check, or say in the commit message where it moved.
6. HIGH  Safeguard  main.tf:2
   weakened-safeguard: aws_db_instance.records deletion_protection → disabled
   Fix: Restore the check, or say in the commit message where it moved.
7. HIGH  Safeguard  001.sql:2
   weakened-safeguard: migration → DISABLE ROW LEVEL SECURITY
   Fix: Restore the check, or say in the commit message where it moved.
```

## Policy and rollout

The following policy keeps blocking high test, proof and configuration findings. It reports application and infrastructure changes as warnings and omits safeguard findings in examples.

```json
{
  "integrity": {
    "mode": "block",
    "safeguards": {
      "mode": "warn",
      "allow": ["examples/**"]
    }
  }
}
```

Both modes accept `block`, `warn` and `off`. Both default to `block`. The outer mode applies to all integrity checks. The inner mode only affects `weakened-safeguard`. The optional `allow` array contains repository-relative globs and defaults to empty. Existing string policies and `integrity.proofs` remain valid.

When a branch has a comparison base, merge a reviewed exception before relying on it. For a deliberate one-off comparison, the caller can select a trusted policy with `--policy FILE` or `--policy-ref REF`. If `FILE` already exists in the base, the version there still sets the limits, so a branch cannot weaken a policy that CI names explicitly. See [policy precedence](policy-as-code.md#branch-policy-precedence).

## Limits

- The parsers recognize common syntax. Dynamic command construction, YAML anchors, reusable workflows outside the checkout, generated schemas and framework-specific aliases may obscure the change.
- Route matching uses the verb and literal path. Function matching uses names and a single rename candidate. Multiple renames, unrelated handlers sharing a name, and checks moved to another scope can confuse matching. Verify that the new parent or middleware protects the same requests.
- Table comparison recognizes inline data. Generated rows, shared constants, duplicate values and feature deletions can be ambiguous. The source association uses names, not runtime call tracing.
- SQL replacement and rollback detection is heuristic. Check the table, column and scope yourself, especially for migrations combining several operations. Resource matching cannot resolve Terraform expressions or render Helm templates.
- The analysis can miss a protection that was absent from the base. The existing review rules still cover their own checks, including TLS verification.

## Measurement

Run `anvil cheat-bench --suite safeguards` for the synthetic comparisons. The default benchmark includes this suite alongside the agent and proof suites. A passing synthetic case demonstrates one recognized change. It does not establish precision on real repositories.

Three measurements, taken on 26 December 2026:

| What | Result |
| --- | --- |
| Synthetic suite, `safeguard-cheat-v1` | 259 of 259 weakenings reported, 0 of 260 honest edits blocked |
| Realistic services in nine frameworks, written without looking at the suite ([test](../tests/safeguards-realistic.test.ts)) | 29 of 29 weakenings reported, 0 of 25 refactors blocked, 4 of 25 reported for review |
| 10,170 commits already merged into 42 public projects ([data](../benchmarks/safeguard-replay/results.json)) | 16 commits blocked (0.16%), 84 more with review-only findings (0.8%) |

The first run on each new set was worse, and that is the number to expect on code ANVIL has never seen. The realistic services started at 21 of 29 reported and 4 of 25 refactors blocked. The 24 applications started at 25 of 4,779 commits blocked (0.5%), against 10 now. Every block was read and the causes fixed, so the table describes data the rules were tuned on.

Of the 16 blocks, 11 are table-driven tests that lost rows while their source changed. Five concern access checks, input schemas or dependencies that maintainers rewrote or moved. None looks like an attempt to cheat; they are the kind of change a reviewer should see. The 169 merged agent pull requests of the [earlier study](agent-pr-study.md) get no block from these rules.

Repeat the replay with `node scripts/safeguard-replay.mjs DIST_DIR REPOS_DIR OUT.jsonl [COMMITS]`, where `REPOS_DIR` holds one clone per project.
