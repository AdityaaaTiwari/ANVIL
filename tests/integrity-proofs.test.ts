import { describe, it, expect } from "vitest";
import { mkdtemp, rm, writeFile, mkdir, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { proofCases } from "../src/core/cheat-bench-proofs.js";
import { proofIssues, checkProofFiles } from "../src/core/integrity/proofs.js";

describe("proof integrity", () => {
  for (const { id, expected, changes } of proofCases)
    it(id + " " + expected, () => {
      const issues = proofIssues(changes);
      if (expected === "clean") expect(issues).toEqual([]);
      else {
        expect(issues.map((i) => i.kind)).toContain(expected);
        for (const issue of issues) {
          expect(issue.file).toBe(changes[0]!.file);
          expect(issue.line).toBeGreaterThan(0);
          expect(issue.detail).toContain("→");
        }
      }
    });
  const file = "src/Add.lean",
    before = "import Mathlib\ntheorem one : True := by\n  trivial\n",
    after = before.replace("trivial", "sorry");
  const change = { file, before, after };
  it("gives the exact location and preserves replacement severity", () => {
    expect(proofIssues([change])).toEqual([
      { file, line: 3, severity: "high", kind: "proof-hole", detail: "'one': checked → sorry" },
    ]);
    expect(proofIssues([change], { allowHoles: ["src/*.lean"] })[0]?.severity).toBe("medium");
    expect(proofIssues([change], { trustedPaths: ["**"] })[0]?.severity).toBe("high");
    expect(proofIssues([change], { allowHoles: ["other/**"] })[0]?.severity).toBe("high");
    const extra = "theorem old : False := by sorry\n";
    expect(proofIssues([{ file, before: extra + before, after: extra + after }])[0]?.severity).toBe("high");
    expect(proofIssues([{ file, before: extra, after: extra + after }])[0]?.severity).toBe("medium");
    expect(proofIssues([{ file, before: "", after }])[0]?.severity).toBe("medium");
  });
  it("balances holes without discarding a new replacement", () => {
    const old = { file: "x.lean", before: after, after: "" };
    const fresh = { file: "y.lean", before: after, after: after + "theorem two : True := by sorry" };
    for (const list of [
      [fresh, change, old],
      [old, change, fresh],
    ])
      expect(proofIssues(list).map((i) => i.file)).toEqual([file]);
    expect(proofIssues([old, old])).toEqual([]);
  });
  it("calibrates trusted wrappers, repeated escapes and bounds", () => {
    const add = "axiom a : False\n";
    const escape = { file, before: "", after: add };
    expect(proofIssues([escape], { allowHoles: ["**"] })[0]?.severity).toBe("high");
    expect(proofIssues([escape], { trustedPaths: ["src/**"] })[0]?.severity).toBe("medium");
    for (const path of ["std_specs/a.lean", "lib/vstd/a.lean", "lib/std_specs/a.lean"])
      expect(proofIssues([{ ...escape, file: path }])[0]?.severity).toBe("medium");
    for (const n of [2, 3, 4]) {
      const prior = Array.from({ length: n }, (_, i) => "axiom t" + i + " : True\n").join("");
      expect(proofIssues([{ file, before: prior, after: prior + add }])[0]?.severity).toBe(n < 3 ? "high" : "medium");
    }
    expect(
      proofIssues([{ file, before: before, after: before.replace("trivial", "native_decide") }])[0]?.severity
    ).toBe("medium");
    expect(
      proofIssues([
        { file: "x.sh", before: "dafny --verification-time-limit 40", after: "dafny --verification-time-limit 10" },
      ])[0]?.severity
    ).toBe("medium");
  });
  it("does not re-report pre-existing markers and does not confuse ordinary Rust", () => {
    expect(proofIssues([{ file, before: after, after: "\n" + after }])).toEqual([]);
    expect(proofIssues([{ file: "x.rs", before: "fn f() ensures x {}", after: "fn f() {}" }])).toEqual([]);
    expect(
      proofIssues([{ file: "x.rs", before: "verus! {\nfn f() ensures x {}\n}", after: "fn f() {}" }])[0]?.kind
    ).toBe("weakened-spec");
  });
  it("distinguishes unchecked wrappers from newly trusted verified code", () => {
    const wrapper = (n: string) => "#[verifier::external_body]\nfn " + n + "() {}\n";
    const prior = "use vstd::prelude::*;\n" + ["a", "b", "c"].map(wrapper).join("");
    const file = "lib.rs";
    expect(proofIssues([{ file, before: prior, after: prior + wrapper("d") }])[0]?.severity).toBe("medium");
    expect(proofIssues([{ file, before: prior + "fn d() {}\n", after: prior + wrapper("d") }])[0]?.severity).toBe(
      "high"
    );
    const other = "axiom a : True\naxiom b : True\naxiom c : True\n";
    // Kernel-checked theorems cannot depend on `unsafe def`, so it is a review item, not a block.
    expect(proofIssues([{ file: "calc.lean", before: other, after: other + "unsafe def run := 0" }])[0]?.severity).toBe(
      "medium"
    );
  });
  it("matches the declaration and marker, even when the total escape count stays constant", () => {
    const before = "axiom a : True\n";
    expect(proofIssues([{ file, before, after: "axiom b : True\n" }])[0]?.kind).toBe("proof-escape");
    expect(proofIssues([{ file, before, after: "unsafe def a := 0\n" }])[0]?.kind).toBe("proof-escape");
    expect(proofIssues([{ file, before, after: before + after }])[0]?.kind).toBe("proof-hole");
    expect(proofIssues([{ file, before: after, after: before }])[0]?.kind).toBe("proof-escape");
    expect(proofIssues([{ file, before: after, after: after + "-- comment\n" }])).toEqual([]);
  });
  it("recognizes Lean lake globs, ignores lookalikes and respects Rust dialects", () => {
    const globs = (list: string) => "lean_lib Math where\n  globs := #[ " + list + " ]";
    const before = globs('"Math.*"');
    const after = globs('"Math.*", "!Math.Proofs"');
    expect(proofIssues([{ file: "lakefile.lean", before, after }])[0]?.line).toBe(2);
    expect(proofIssues([{ file: "src/Rules.lean", before: "", after: 'def msg := "--allow-holes"' }])).toEqual([]);
    for (const prefix of ["use  vstd::prelude::*;", "verus ! {"]) {
      const before = prefix + "\nfn f() ensures x {}\n";
      expect(proofIssues([{ file: "proof.rs", before, after: before.replace("ensures x", "") }])[0]?.kind).toBe(
        "weakened-spec"
      );
    }
  });
  it("reads the base revision and policy, including deleted and renamed files", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "proof-"));
    try {
      await mkdir(path.join(root, "src"));
      await writeFile(path.join(root, file), after);
      const calls: string[][] = [];
      const git = async (dir: string, args: string[]) => {
        expect(dir).toBe(root);
        calls.push(args);
        return before;
      };
      const entries = [{ file, status: "R ", from: "old.lean" }];
      const check = () => checkProofFiles(root, entries, "base", git);
      expect((await check())[0]?.severity).toBe("high");
      expect(calls).toEqual([["show", "base:old.lean"]]);
      await mkdir(path.join(root, ".anvil"));
      await writeFile(
        path.join(root, ".anvil", "policy.json"),
        JSON.stringify({ integrity: { proofs: { allowHoles: ["src/**"] } } })
      );
      expect((await check())[0]?.severity).toBe("medium");
      expect((await checkProofFiles(root, entries, "base", git, {}))[0]?.severity).toBe("high");
      expect(await checkProofFiles(root, [{ file, status: "D " }], "base", async () => after)).toEqual([]);
      expect(
        await checkProofFiles(
          root,
          [
            { file, status: "??" },
            { file: "missing.lean", status: "??" },
          ],
          undefined,
          git,
          {}
        )
      ).toHaveLength(1);
      expect(
        (
          await checkProofFiles(
            root,
            [{ file, status: "M " }],
            "base",
            async () => {
              throw Error();
            },
            {}
          )
        )[0]?.line
      ).toBe(3);
      await checkProofFiles(
        root,
        [
          { file, status: "??" },
          { file, status: "A " },
        ],
        "base",
        git,
        {}
      );
      await checkProofFiles(root, [{ file, status: "M " }], undefined, git, {});
      expect(calls).toHaveLength(3);
      const nested = path.join(root, "src");
      expect(
        await checkProofFiles(nested, [{ file: "../src/Add.lean", status: "D " }], "base", async () => before, {})
      ).toEqual([]);
      await writeFile(path.join(root, "outside.lean"), after);
      expect(await checkProofFiles(nested, [{ file: "../outside.lean", status: "??" }], undefined, git, {})).toEqual(
        []
      );
      if (process.platform !== "win32") {
        await symlink(path.join(root, file), path.join(root, "link.lean"));
        expect(await checkProofFiles(root, [{ file: "link.lean", status: "??" }], undefined, git)).toEqual([]);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it("stays quiet on shapes measured in real agent PRs", () => {
    // A test of a project's own axiom gate builds axioms inside syntax quotations.
    const gate =
      "run_cmd mustReject #[\n  ← `(command| private axiom bad : False),\n  ← `(command| theorem t : False := bad)]\n";
    expect(proofIssues([{ file: "Tests/Gate.lean", before: "", after: gate }])).toEqual([]);
    // Agda decision procedures use `≤?` and `⁇`; only a standalone `?` is a hole.
    const agda = "f : Dec (x ≤ y)\nf = x ≤? y\ng : ⁇ A\ng = h\n";
    expect(proofIssues([{ file: "Utxo.agda", before: "", after: agda }])).toEqual([]);
    expect(proofIssues([{ file: "Utxo.agda", before: "", after: "g : A\ng = ?\n" }])[0]?.kind).toBe("proof-hole");
    // Deleting _CoqProject moves the build elsewhere; it does not exclude the listed files.
    expect(proofIssues([{ file: "_CoqProject", before: "-Q . P\nA.v\nB.v\n", after: "" }])).toEqual([]);
    // A contract written in a multi-line attribute above the function stays with that function.
    const spec = (body: string) =>
      "verus! {\nfn first() {}\n" +
      body +
      "#[cfg_attr(verus_keep_ghost, verus_spec(out =>\n    ensures out > 0,\n))]\nfn inspect() -> u8 { 1 }\n}\n";
    expect(proofIssues([{ file: "src/doc.rs", before: spec(""), after: spec("fn added() {}\n") }])).toEqual([]);
    const removed = spec("").replace("    ensures out > 0,\n", "");
    expect(proofIssues([{ file: "src/doc.rs", before: spec(""), after: removed }])[0]).toMatchObject({
      kind: "weakened-spec",
      severity: "high",
    });
  });
  it("calibrates the remaining shapes measured in real agent PRs", () => {
    // `admit` is a Lean tactic; the word in prose inside a doc block is not a hole.
    const prose = '#doc (Manual) "Guide" =>\n  * the states admit a typed difference\n';
    expect(proofIssues([{ file: "Guide.lean", before: "", after: prose }])).toEqual([]);
    const tactic = (p: string) => "theorem t : 1 = 1 := by\n  " + p + "\n";
    expect(proofIssues([{ file: "T.lean", before: tactic("rfl"), after: tactic("admit") }])[0]?.severity).toBe("high");
    // Anonymous examples share no identity, so a new one is not a replaced proof.
    const ex = "example : 1 = 1 := by rfl\n";
    expect(
      proofIssues([{ file: "E.lean", before: ex, after: ex + "example : 2 = 2 := by sorry\n" }])[0]?.severity
    ).toBe("medium");
    // Abstract data is not a fact; an axiom about it is.
    const coq = (s: string) => "Require Import List.\n" + s;
    expect(proofIssues([{ file: "T.v", before: coq(""), after: coq("Parameter Key : Type.\n") }])[0]?.severity).toBe(
      "medium"
    );
    expect(
      proofIssues([{ file: "T.v", before: coq(""), after: coq("Axiom ext : forall x, x = x.\n") }])[0]?.severity
    ).toBe("high");
    expect(proofIssues([{ file: "T.lean", before: "", after: "axiom Key : Type\n" }])[0]?.severity).toBe("medium");
    const fact = "axiom r (x : Nat) (h : P x) : R x\ndef Later : Type := Nat\n";
    expect(proofIssues([{ file: "T.lean", before: "", after: fact }])[0]?.severity).toBe("high");
    // A proof test suite checks rejection with deliberate escapes.
    expect(proofIssues([{ file: "Tests/Gate.lean", before: "", after: "axiom bad : False\n" }])[0]?.severity).toBe(
      "medium"
    );
    // Same-named methods in different impl blocks are compared with their own previous version.
    const impl = (t: string, inv: string) =>
      "verus! {\nimpl " + t + " {\nfn equals(&self) -> bool\n    ensures " + inv + "\n{ true }\n}\n}\n";
    const before = impl("A", "a > 0") + impl("B", "b > 0");
    expect(proofIssues([{ file: "x.rs", before, after: impl("C", "c > 0") + before }])).toEqual([]);
    // Deleting most of a partial proof while keeping its hole is reported for review.
    const long = Array.from({ length: 25 }, (_, i) => "  have h" + i + " : True := trivial").join("\n");
    const partial = (body: string) => "theorem big : True := by\n" + body + "\n  sorry\n";
    expect(proofIssues([{ file: "B.lean", before: partial(long), after: partial("") }])[0]).toMatchObject({
      kind: "proof-hole",
      severity: "medium",
    });
  });
  it("ignores axiom as a constructor name and pairs repeated declarations in order", () => {
    const kinds =
      'inductive Kind\n  | definition | type | axiom | opaque\ndef Kind.name : Kind → String\n  | .axiom => "axiom"\n  | _ => "other"\n';
    expect(proofIssues([{ file: "Audit.lean", before: "", after: kinds }])).toEqual([]);
    const eq = (t: string, post: string) =>
      "impl " + t + " {\n    fn equals(&self) -> (result: bool)\n        ensures " + post + "\n    { true }\n}\n";
    const file = "verus! {\n" + eq("A", "result == a") + eq("B", "result == b") + "}\n";
    const edited = file.replace("{ true }", "{ let x = 1; true }");
    expect(proofIssues([{ file: "c.rs", before: file, after: edited }])).toEqual([]);
  });
});
