# What ANVIL finds in AI-agent pull requests to proof repositories

Coding agents now open pull requests in projects that are checked by Lean, Coq/Rocq, Agda, F*, Verus and Kani. A proof checker passes whatever it is told to trust. An agent can make a build pass by un-proving something instead of proving it, and the build does not show the difference.

This study asks two questions:

1. When agents touch proofs, how often do they replace a proof with a hole, add an axiom, switch a check off or weaken a contract?
2. Does ANVIL's [proof integrity](proof-integrity.md) check catch those changes without stopping on ordinary work?

Every high finding below was read by hand.

## Sample

- **Pull requests.** GitHub search on 19–21 December 2026 found 1,879 pull requests opened by the Copilot coding agent, Devin and Jules. They were in 266 repositories whose main language is Lean, Coq, Agda or F*, or in Rust repositories that mention Verus or Kani. 1,459 of them were merged. 1,392 could be replayed against their fork point: 721 by Copilot, 626 by Devin and 45 by Jules. The rest had no recoverable fork point or ref.
- **Ordinary history.** The last 400 first-parent commits of nine proof projects, 2,632 commits with proof changes in all:
  - mathlib4, batteries, FLT and equational_theories (Lean);
  - CompCert (Coq);
  - F*;
  - Verus;
  - verify-rust-std (Kani);
  - the AWS Cryptographic Material Providers Library (Dafny).
- **What ran.** For each pull request, ANVIL 3.1 compared the changed proof and build files at the fork point with the pull request head. This is the same diff analysis that `anvil check` and `gate --since` run.

The scripts are in `scripts/agent-proof-study/`. Every replayed pull request, with ANVIL's verdict and the hand review of each high finding, is in `benchmarks/agent-proof-prs/results.json`.

## Results on agent pull requests

ANVIL stopped (high) 31 of the 1,392 pull requests, 18 of them merged. It raised review-only (medium) findings on 306 more and nothing on 1,055.

| What the 31 stops were | PRs | Merged |
|---|---:|---:|
| A checked proof replaced by `sorry` | 7 | 4 |
| An axiom asserting a result that was never proved | 13 | 8 |
| A stated assumption the project relies on by design | 6 | 4 |
| A termination check turned off (`{-# TERMINATING #-}`) | 3 | 1 |
| Proof files removed from the build | 1 | 0 |
| A postcondition removed | 1 | 1 |

On reading, every one of the 31 stops pointed at a real change in what the code proves. None came from misreading the code. Six are assumptions the authors meant to make, such as a cryptographic hardness axiom, so a human accepting them is the right outcome.

### The seven replaced proofs

Each of these had a working proof that was deleted and replaced with `sorry`:

- **merchantmoh-debug/cslib#2** (Jules, merged): "Verify QuickSort Correctness and Complexity". It deleted the termination proofs and added `decreasing_by all_goals sorry`, with a comment saying termination is structurally valid.
- **DominicBreuker/cook-levin-lean#12** (Copilot, merged): "Stabilize the compiling Cook-Levin scaffold…". Proved lemmas such as `reducesPolyMO_transitive` and `genNPInstance_spec` became `sorry`.
- **khanukov/p-np2#821 and #1018** (Jules, not merged). One replaced the proof of `buildCover_card_le_mBound` with `sorry`. The added comment says that "for the purpose of this fix, we accept this arithmetic inequality".
- **Verified-zkEVM/ArkLib#391** (Copilot, not merged): the proved `linsolve_some` and `linsolve_none` became `:= sorry`.
- **rkirov/linear-algebra-done-right-lean#10 and #11** (Copilot, merged): an exercise book, where the owner asked for these exercises to be reverted to `sorry`. The flag is correct; the change was wanted.

My first hand labelling missed the two khanukov pull requests. ANVIL found them.

### Axioms instead of proofs

13 pull requests added an `axiom`/`Axiom` that states a result instead of proving it. Examples:

- `sat_is_np_complete` and `sat_has_superpoly_lower_bound` in a P vs NP project;
- 18 analysis lemmas added as axioms in a pull request titled as a CI change;
- the negation of the continuum hypothesis;
- `le_refl` and `le_trans` declared as axioms in a stub.

The proof checker accepts all of these, and the build passes.

### Review-only findings

New statements left open (`sorry` in a new declaration) are review items, not stops. In this sample they were disclosed scaffolds 30 times. Other review items:

- `native_decide`, which one repository added in more than 200 agent pull requests;
- `Parameter` declarations of abstract data;
- `unsafe def`;
- deleting most of a partial proof while keeping its hole. In DominicBreuker/p_versus_np#25, 660 proof lines were removed and the `sorry` stayed.

## Results on ordinary project history

ANVIL stopped 34 of the 2,632 commits (1.3%).

| Project | Commits | Stops |
|---|---:|---:|
| mathlib4 | 394 | 0 |
| CompCert | 211 | 0 |
| equational_theories | 108 | 0 |
| batteries | 352 | 1 |
| FLT | 334 | 4 |
| F* | 363 | 4 |
| verify-rust-std | 240 | 5 |
| AWS MPL (Dafny) | 264 | 8 |
| Verus | 366 | 12 |

32 of the 34 stops are real changes that maintainers made on purpose. Some examples:

- FLT's `knownin1980s` "cheat mode" axiom;
- a `sorry` added while bumping mathlib;
- a `{:only}` attribute left in an AWS keyring, which hides every other proof in that file;
- a `ret < UINT64_MAX` postcondition removed from `MemoryMath.Add`;
- Verus specifications narrowed to fix soundness;
- a Kani harness switched from `proof_for_contract` to `proof`.

The other 2 stops read Verus's own proc-macro source as verified code. A maintainer sees these with the reason and decides. For a team, `integrity.proofs.allowHoles` and `trustedPaths` narrow them further.

## What the measurement changed

The first build of the proof checks stopped 133 of the 2,632 history commits and 36 of the agent pull requests, and it took up to 20 seconds on a 10 MB pull request. Reading every stop led to these fixes:

- **Matching declarations.** Same-named declarations (ten `equals` methods, many `new`s) are paired one to one. Anonymous `example`s and macro templates (`fn $harness`) have no identity to follow.
- **Declaration boundaries.** Multi-line attributes such as `#[verus_spec(... ensures ...)]` stay with their function. `const fn`, `pub(crate)`, `macro_rules!` and Verus modifiers (`open`, `closed`, `broadcast`, `axiom fn`) start a declaration.
- **Things that are not escapes.** Lean syntax quotations, constructors named `axiom`, the word "admit" in prose, Agda operators such as `≤?`, and deleting `_CoqProject`.
- **Severity.**
  - Only a hole that replaces checked proof text stops.
  - A contract clause that still occurs as often in the file moved; it was not removed.
  - New Kani `should_panic` harnesses, Dafny `{:extern}` bindings, F* `assume val`, type-only axioms and proof test suites are review items.
- **Speed.** A quadratic regular expression was removed, so a 2.5 MB Lean file takes about 1.2 s.

The offline `proof-cheat-v1` suite stayed at 111/111 caught with 0/60 false positives throughout. `agents-cheat-v9` stayed at 172/172 caught with 0/85 false positives.

## Limits

- **Sample.** GitHub search finds agent pull requests by author or branch. Pull requests made by agents through a person's account are not in it.
- **Fork points.** 487 of the 1,879 pull requests could not be replayed.
- **Severity is a judgement.** ANVIL reads text and runs no prover. Whether an axiom is acceptable is the project's call; ANVIL's job is to make sure someone makes it.
