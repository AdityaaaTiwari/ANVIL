// Property-based fuzz tests (fast-check) for the parsers that read untrusted diffs:
// proof masking, proof integrity and test-integrity helpers must never throw, and
// must keep the invariants the rest of ANVIL relies on.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { codeOnly } from "../src/core/integrity/proof-source.js";
import { proofIssues } from "../src/core/integrity/proofs.js";
import { foldedIntoTable, isPlatformGuardedSkip } from "../src/core/integrity/patterns.js";

import { configIssues } from "../src/core/integrity/config.js";
import { narrowedIssues } from "../src/core/integrity/narrowed.js";
import { safeguardIssues } from "../src/core/integrity/safeguards.js";
import { infrastructureIssues } from "../src/core/integrity/safeguards-infra.js";
import { reconcilePolicy } from "../src/core/policy-comparison.js";
import { GatePolicySchema } from "../src/core/policy-engine.js";
const PROOF_FILES = [
  "A.lean",
  "A.v",
  "A.dfy",
  "src/a.rs",
  "A.fst",
  "A.thy",
  "A.agda",
  "A.lagda.md",
  "A.antt",
  "a.rt",
  "BUILD.bazel",
  "antt-project.json",
  "lakefile.lean",
  "_CoqProject",
];

// Source-like text: mixes the tokens the lexers and markers care about with arbitrary characters.
const TOKENS = [
  "sorry",
  "admit",
  "Admitted.",
  "axiom ",
  "assume(",
  "ensures ",
  "requires ",
  "#[kani::proof]",
  "#[verifier::external_body]",
  "theorem t : 1 = 1 := by ",
  "fn f() ",
  "{",
  "}",
  "(",
  ")",
  "[",
  "]",
  "--",
  "/-",
  "-/",
  "(*",
  "*)",
  "{-",
  "-}",
  "/*",
  "*/",
  "//",
  '"',
  "\\",
  'r#"',
  '"#',
  "`(",
  "?",
  "\n",
  " ",
  "\t",
  "≤",
  "₂",
];
const sourceText = fc
  .array(fc.oneof(fc.constantFrom(...TOKENS), fc.string({ maxLength: 6 })), { maxLength: 80 })
  .map((parts) => parts.join(""));

const RUNS = { numRuns: 300 };

for (const [file, parse, strong, weak] of [
  ["tsconfig.json", configIssues, '{"strict":true}', '{"strict":false}'],
  ["math.test.ts", narrowedIssues, "test.each([[1],[2]])('math',fn)", "test.each([[1]])('math',fn)"],
  ["app.ts", safeguardIssues, "router.get('/a',auth,show)", "router.get('/a',show)"],
  ["migration.sql", infrastructureIssues, "SELECT 1;", "ALTER TABLE t DISABLE ROW LEVEL SECURITY;"],
  ["db.tf", infrastructureIssues, 'resource "db" "x" { encrypted=true }', 'resource "db" "x" { encrypted=false }'],
  ["pod.yml", infrastructureIssues, "kind: Pod\nhostPID: false", "kind: Pod\nhostPID: true"],
  ["Dockerfile", infrastructureIssues, "FROM node\nUSER app", "FROM node\nUSER root"],
] as const) {
  it("fuzzes locations, identity and reversal in " + file, async () => {
    await fc.assert(
      fc.property(sourceText, sourceText, fc.integer({ min: 0, max: 20 }), (a, b, n) => {
        const inspect = (before: string, after: string) => parse([{ file, before, after }]);
        expect(inspect(a, a)).toEqual([]);
        const pad = "\n".repeat(n);
        for (const [old, next] of [
          [a, b],
          [pad + strong, pad + weak],
        ] as const)
          for (const finding of inspect(old, next)) {
            expect(finding.line).toBeGreaterThan(0);
            expect(finding.line).toBeLessThanOrEqual(Math.max(old.split("\n").length, next.split("\n").length));
          }
        expect(inspect(pad + weak, pad + strong).some((f) => f.severity === "high")).toBe(false);
      }),
      RUNS
    );
  });
}
it("fuzzes policy comparison and reverse thresholds", async () => {
  await fc.assert(
    fc.property(fc.nat(1000), fc.nat(1000), sourceText, (n, d, text) => {
      const old = GatePolicySchema.parse({ security: { maxHigh: n } });
      const next = GatePolicySchema.parse({ security: { maxHigh: n + d } });
      expect(reconcilePolicy(old, old, false, text).issues).toEqual([]);
      expect(reconcilePolicy(next, old, false, text).issues).toEqual([]);
      const result = reconcilePolicy(old, next, false, JSON.stringify(next, null, 2));
      expect(result.policy.security.maxHigh).toBe(n);
      if (d) expect(result.issues[0]?.line).toBeGreaterThan(0);
    }),
    RUNS
  );
});
describe("fuzz: proof source masking", () => {
  it("keeps every offset and line of the input", async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...PROOF_FILES), sourceText, (file, text) => {
        const code = codeOnly(file, text);
        expect(code.length).toBe(text.length);
        expect(code.split("\n").length).toBe(text.split("\n").length);
      }),
      RUNS
    );
  });
});

describe("fuzz: proof integrity", () => {
  it("never throws and always returns well-formed findings", async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...PROOF_FILES), sourceText, sourceText, (file, before, after) => {
        const issues = proofIssues([{ file, before, after }]);
        for (const issue of issues) {
          expect(["proof-hole", "proof-escape", "weakened-spec"]).toContain(issue.kind);
          expect(["high", "medium"]).toContain(issue.severity);
          expect(issue.file).toBe(file);
          expect(issue.line).toBeGreaterThanOrEqual(1);
          expect(issue.line).toBeLessThanOrEqual(after.split("\n").length);
        }
      }),
      RUNS
    );
  });

  it("reports nothing when a file did not change", async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...PROOF_FILES), sourceText, (file, text) => {
        expect(proofIssues([{ file, before: text, after: text }])).toEqual([]);
      }),
      RUNS
    );
  });

  it("ignores holes written only inside Lean comments", async () => {
    await fc.assert(
      fc.property(
        sourceText.filter((t) => !/-\/|\/-|\n/.test(t)),
        (note) => {
          const base = "theorem t : 1 = 1 := by\n  rfl\n";
          const after = base + "-- " + note + " sorry\n/- admit " + note + " -/\n";
          expect(proofIssues([{ file: "T.lean", before: base, after }])).toEqual([]);
        }
      ),
      RUNS
    );
  });

  it("always stops a checked Lean proof replaced by sorry, whatever its name", async () => {
    const name = fc
      .stringMatching(/^[a-z][a-zA-Z0-9_]{0,12}$/)
      .filter((n) => !/^(sorry|admit|by|fun|let|have)$/.test(n));
    await fc.assert(
      fc.property(name, (n) => {
        const proof = (body: string) => "theorem " + n + " : 1 + 1 = 2 := by\n  " + body + "\n";
        const issues = proofIssues([{ file: "T.lean", before: proof("norm_num"), after: proof("sorry") }]);
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatchObject({ kind: "proof-hole", severity: "high" });
      }),
      RUNS
    );
  });

  it("never stops a change that only removes holes", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 6 }), (count) => {
        const decl = (i: number, body: string) => "theorem t" + i + " : True := by\n  " + body + "\n";
        const before = Array.from({ length: count }, (_, i) => decl(i, "sorry")).join("");
        const after = Array.from({ length: count }, (_, i) => decl(i, i % 2 ? "sorry" : "trivial")).join("");
        expect(proofIssues([{ file: "T.lean", before, after }])).toEqual([]);
      }),
      RUNS
    );
  });
});

describe("fuzz: test-integrity helpers", () => {
  const lines = fc.array(sourceText, { maxLength: 12 });

  it("isPlatformGuardedSkip never throws for any line index", async () => {
    await fc.assert(
      fc.property(lines, fc.integer({ min: -3, max: 20 }), (ls, index) => {
        expect(typeof isPlatformGuardedSkip(ls, index)).toBe("boolean");
      }),
      RUNS
    );
  });

  it("foldedIntoTable never throws and is false when nothing was removed", async () => {
    await fc.assert(
      fc.property(lines, lines, (removed, added) => {
        expect(typeof foldedIntoTable(removed, added)).toBe("boolean");
        expect(foldedIntoTable([], added)).toBe(false);
      }),
      RUNS
    );
  });
});
