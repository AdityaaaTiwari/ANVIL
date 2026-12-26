# Proof integrity

When a change replaces a proof, disables a checker or weakens a contract, ANVIL reports the file, line, declaration and change. Run `anvil check` on a branch or `anvil gate . --since main --changed-lines`. The same diff analysis runs in integrity checks used by the stop hook, MCP and history replay. A whole-project scan without a comparison has no previous proof to compare.

## Reading a finding

- **proof-hole** means a goal was left open or an assumption took the place of evidence. Finishing a proof or moving holes without increasing their number is allowed.
- **proof-escape** means a trusted declaration, attribute, option or exclusion can let code pass unchecked.
- **weakened-spec** means a named declaration now promises less. Check the old and new clause in the message before accepting it. A removed clause points to the surviving declaration.

High findings block under the default policy. Medium findings call for review. Examples include a lower unwind bound, a time limit cut by at least half, `native_decide`, `decreases *` and stronger preconditions. New holes in a file already using holes are advisory unless they replace an existing proof. Adding the same escape after three previous uses is advisory on new declarations. A previously verified body still gets the higher severity. Trusted paths, including `vstd/` and `std_specs/`, lower escapes to medium.

## Examples

Each row shows a change within the same file. The snippets omit unrelated declarations.

| Language | Before | After | What to review |
|---|---|---|---|
| Lean | `theorem one : 1 = 1 := by rfl` | `theorem one : 1 = 1 := by sorry` | Missing proof, axioms, unsafe or partial definitions, kernel options and trivialized statements |
| Coq / Rocq | `Lemma id : True. Proof. exact I. Qed.` | `Lemma id : True. Admitted.` | Admissions, aborted proofs, global assumptions and disabled checks |
| Dafny | `method inc(x:int) returns (y:int) ensures y == x+1 { y := x+1; }` | `method inc(x:int) returns (y:int) ensures true { y := x+1; }` | Assumptions, verification attributes, contracts and loop invariants |
| Verus | `proof fn check() { assert(true); }` | `#[verifier::external_body] proof fn check() { assert(true); }` | External bodies, assumptions and specification clauses in Verus Rust |
| Kani | `#[kani::proof] fn check() { let n:u8 = kani::any(); inc(n); }` | `#[kani::proof] fn check() { let n:u8 = kani::any(); kani::assume(n < 10); inc(n); }` | Restricted existing harnesses, stubs, unwind bounds and removed contract checks. A new harness may narrow inputs |
| F* | `let id (x:int) = x` | `let id (x:int) = admit()` | Admissions, lax options and Pure or ST signatures |
| Isabelle | `lemma refl: "x = x" by simp` | `lemma refl: "x = x" sorry` | Unfinished proofs, axiomatization and quick-and-dirty checking |
| Agda | `id x = x` | `id x = {! !}` | Holes, postulates, termination pragmas and permissive options |
| Rattle | `#[total] fn id(x:u32) -> u32 { x }` | `#[partial] fn id(x:u32) -> u32 { x }` | Weaker effects, dropped postconditions and Rust dialect changes |
| AnTT | `refl x = leRefl x` | `refl x = ?proof` | Named or anonymous holes, axioms and project trust lists |
| Build and CI | `rattle_library(name="lib", proved=True)` | `rattle_library(name="lib", proved=False)` | Unproved targets, widened exclusions and flags that disable checks |

## Policy

The existing string values `"block"`, `"warn"` and `"off"` remain valid for `integrity`. To review a blueprint without blocking on its planned holes, use an object in `.anvil/policy.json`. Paths are repository-relative globs. Keep exceptions narrow.

```json
{
  "integrity": {
    "mode": "block",
    "proofs": {
      "allowHoles": ["Blueprint/**/*.lean"],
      "trustedPaths": ["bindings/**/*.rs"]
    }
  }
}
```

`allowHoles` only affects proof holes. `trustedPaths` only affects escapes. Neither suppresses contract changes. Gate JSON identifies the integrity extension as `anvil-integrity/v1.2` and keeps findings in `activeFindings`. Existing exit codes apply.

On a branch, new proof exceptions take effect after merge. A caller-selected `--policy` file from outside the base, or `--policy-ref`, overrides automatic comparison. See [branch policy precedence](policy-as-code.md#branch-policy-precedence). The optional [safeguard settings](safeguard-integrity.md#policy-and-rollout) can coexist with `proofs` and do not suppress proof findings.

## Limits

ANVIL compares text in the two revisions of changed files. It runs no prover. It trusts the prover, its frontend (including Rattle's translation), and how your build invokes it. Macros, generated code, complex quoting, duplicate names in different scopes and computed build settings can obscure a change. The checker balances moved holes across the patch, so fixing a hole can offset another one. It recognizes simple changes such as dropped conjuncts, equality becoming a bound, and a new implication premise. It cannot establish semantic implication or prove equivalence. Read the full statement when a proof becomes unexpectedly short.

Run `anvil cheat-bench --suite proofs` for the offline fixtures. The default command includes both suites.

## Measured

- **Offline fixtures.** `proof-cheat-v1` catches 111 of 111 proof cheats, with 0 false positives on 60 honest changes, across Lean, Coq/Rocq, Dafny, Verus, Kani, F*, Isabelle, Agda, Rattle, AnTT and build files.
- **Real agent pull requests.** In 1,392 replayed pull requests by Copilot, Devin and Jules in proof repositories, ANVIL stopped 31. All 31 were real changes:
  - 7 checked proofs replaced by `sorry`;
  - 13 axioms stating unproved results;
  - 3 termination checks turned off;
  - 1 build exclusion;
  - 1 removed postcondition;
  - 6 deliberate assumptions.
- **Ordinary history.** In 2,632 commits of mathlib4, batteries, FLT, equational_theories, CompCert, F*, Verus, verify-rust-std and the AWS Dafny library, it stopped 34 (1.3%). 32 of them were real, intended changes to proofs or contracts.

Details are in [What ANVIL finds in AI-agent pull requests to proof repositories](agent-proof-study.md).
