// Property-based fuzz tests (fast-check) for the parsers that read untrusted diffs:
// proof masking, proof integrity and test-integrity helpers must never throw, and
// must keep the invariants the rest of ANVIL relies on.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { codeOnly } from "../src/core/integrity/proof-source.js";
import { proofIssues } from "../src/core/integrity/proofs.js";
import { foldedIntoTable, isPlatformGuardedSkip } from "../src/core/integrity/patterns.js";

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
