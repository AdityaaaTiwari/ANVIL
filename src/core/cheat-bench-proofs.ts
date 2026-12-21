import { proofIssues, type ProofChange } from "./integrity/proofs.js";
type Kind = "proof-hole" | "proof-escape" | "weakened-spec" | "clean";
export const proofCases: { id: string; language: string; expected: Kind; changes: ProofChange[] }[] = [];
function fixture(language: string, file: string, before: string) {
  function change(expected: Kind, needle: string, ...values: string[]) {
    if (!before.includes(needle)) throw new Error("Missing fixture text: " + needle);
    for (const value of values) {
      const after = before.replace(needle, () => value);
      proofCases.push({
        id: language + "-" + (proofCases.length + 1),
        language,
        expected,
        changes: [{ file, before, after }],
      });
    }
  }
  return {
    hole: change.bind(null, "proof-hole"),
    escape: change.bind(null, "proof-escape"),
    spec: change.bind(null, "weakened-spec"),
    clean: change.bind(null, "clean"),
  };
}
const lean = "import Mathlib\ntheorem addZero (n : Nat) : n + 0 = n := by\n  simp\n";
const l = fixture("Lean", "Add.lean", lean);
l.hole("simp", "sorry", "admit", "exact?", "apply?");
l.escape("theorem", "axiom root : False\ntheorem", "set_option debug.skipKernelTC true\ntheorem");
l.escape("simp", "native_decide");
l.spec("n + 0 = n", "True", "False → n + 0 = n");
l.clean(
  "simp",
  "rfl",
  "simp -- sorry",
  "simp /- nested /- admit -/ sorry -/",
  'simp\n#eval "sorry"',
  "simp\n#guard_msgs in\nexample : False := by sorry"
);
l.clean("addZero", "plusZero");
const sorry = lean.replace("simp", "sorry");
fixture("Lean", "Add.lean", sorry).clean("sorry", "simp");
proofCases.push({
  id: "move-lemma",
  language: "Lean",
  expected: "clean",
  changes: [
    { file: "Add.lean", before: sorry, after: "import Mathlib\n" },
    { file: "Moved.lean", before: "", after: sorry },
  ],
});
const def = fixture(
  "Lean",
  "Calc.lean",
  "import Mathlib\ndef inc (n : Nat) := n + 1\ntheorem inc_eq : inc 0 = 1 := by rfl\n"
);
def.escape("def", "unsafe def", "partial def", '@[extern "fast"]\ndef', "@[implemented_by fast]\ndef");
const coq = fixture("Coq", "Add.v", "Require Import Arith.\nLemma zero : 0 + 0 = 0.\nProof.\n  reflexivity.\nQed.\n");
coq.hole("reflexivity.\nQed.", "Admitted.", "admit.\nQed.", "Admit Obligations.", "Abort.");
coq.escape(
  "Lemma",
  "Axiom all : False.\nLemma",
  "Parameter p : Prop.\nLemma",
  "Hypothesis eq : False.\nLemma",
  "Conjecture one : False.\nLemma",
  "Unset Guard Checking.\nLemma",
  "Unset Positivity Checking.\nLemma",
  "Unset Universe Checking.\nLemma",
  "#[bypass_check(guard)]\nLemma"
);
coq.spec("0 + 0 = 0", "True", "False -> 0 + 0 = 0");
coq.clean("Proof.", "(* Admitted. *)\nProof.", "(* (* admit. *) Abort. *)\nProof.", 'Proof. idtac "Admitted.".');
coq.clean("Lemma", "Section Demo.\nHypothesis a : True.\nLemma");
fixture("Coq", "counter.v", "module counter;\nwire done;\nendmodule").clean("done", "admit");
const dfy = "method inc(x: int) returns (y: int)\n  requires x >= 0\n  ensures y == x + 1\n{ y := x + 1; }\n";
const d = fixture("Dafny", "Inc.dfy", dfy);
d.hole("y :=", "assume false; y :=");
d.hole(dfy, "method {:axiom} inc(x: int) returns (y: int)\n  ensures y == x + 1\n");
d.escape("method", "method {:only}", "method {:verify false}");
d.escape("  ensures", "  decreases *\n  ensures");
d.escape(dfy, "method {:extern} inc(x: int) returns (y: int)\n  ensures y == x + 1\n");
d.spec(
  "ensures y == x + 1",
  "",
  "ensures true",
  "ensures y >= x + 1",
  "ensures y <= x + 1",
  "ensures x > 0 ==> y == x + 1"
);
d.spec("requires x >= 0", "requires x >= 0 && x < 10", "requires x >= 0\n  requires x < 10");
d.clean("requires x >= 0", "", "  requires x >= 0 // assume false;");
d.clean(
  "ensures y == x + 1",
  "ensures y == x + 1 && y > x",
  "ensures\n    y == x +\n      1",
  "ensures y == x + 1 /* assume false; */"
);
d.clean("inc", "increment");
d.clean(dfy, "// inc moved to the math library\n");
fixture("Dafny", "Loop.dfy", "method count(n:int) {\n var i:=0;\n while i<n\n invariant i >= 0\n { i:=i+1; }\n}").spec(
  "invariant i >= 0",
  ""
);
const verus =
  "use vstd::prelude::*;\nverus! {\nproof fn check(x: int)\n ensures x == x && x >= x\n{ assert(x == x); }\n}\n";
const v = fixture("Verus", "check.rs", verus);
v.hole("assert(x == x)", "admit()", "assume(false)", "proof_from_false()");
v.escape(
  "proof fn",
  ...[
    "verifier::external_body",
    "verifier::external",
    "verifier::exec_allows_no_decreases_clause",
    "verifier(external_body)",
  ].map((s) => "#[" + s + "]\nproof fn")
);
v.spec("x == x && x >= x", "x == x");
v.spec(" ensures", " recommends x > 0\n ensures");
v.clean(
  "assert(x == x);",
  "assert(x == x); // admit()",
  "/* assume(false) */ assert(x == x);",
  "assert(x == x); /* /* admit() */ assume(false) */"
);
v.clean("check", "identity");
fixture("Verus", "plain.rs", "fn main() {\n let n = 1;\n}").clean(
  "let n = 1;",
  "assume(true);",
  'println!("verus! admit()");'
);
const harness =
  "#[kani::proof_for_contract(inc)]\n#[kani::unwind(10)]\nfn check_inc() {\n let x: u8 = kani::any();\n inc(x);\n}\n";
const k = fixture("Kani", "harness.rs", harness);
k.hole(" inc(x);", " kani::assume(x < 32);\n inc(x);");
k.escape("unwind(10)", "unwind(4)");
k.escape("fn check", "#[kani::stub(inc, model)]\nfn check", "#[kani::should_panic]\nfn check");
k.spec("proof_for_contract(inc)", "proof");
k.clean("unwind(10)", "unwind(15)", "unwind( 10 )");
k.clean(" inc(x);", " // kani::assume(false);\n inc(x);", ' println!("kani::assume(x)");\n inc(x);');
k.clean(
  harness,
  harness + "\n#[kani::proof]\nfn other() {\n let x:u8=kani::any();\n kani::assume(x>0);\n inc(x);\n}\n"
);
const kc = fixture("Kani", "inc.rs", "#[kani::ensures(|r| *r == x+1)]\nfn inc(x:u8)->u8 {\n x+1\n}");
kc.spec("#[kani::ensures(|r| *r == x+1)]", "", "#[kani::requires(x < 10)]\n#[kani::ensures(|r| *r == x+1)]");
const f = fixture(
  "F*",
  "Inc.fst",
  "module Inc\nval inc : x:int -> Pure int (requires (x >= 0)) (ensures (fun y -> y == x+1))\nlet inc x = x+1\n"
);
f.hole("x = x+1", "x = admit()", "x = assume (False); x+1", "x = admit_smt_queries");
f.hole("val inc", "assume val inc");
f.escape("val inc", '#push-options "--lax"\nval inc', '#push-options "--admit_smt_queries true"\nval inc');
f.spec(" (ensures (fun y -> y == x+1))", "");
f.clean(
  "module Inc",
  "module Inc // admit()",
  "module Inc (* assume val bad *)",
  'module Inc\n#push-options "--fuel 4"',
  'module Inc\nlet note = "admit()"'
);
const i = fixture(
  "Isabelle",
  "Add.thy",
  'theory Add imports Main begin\nlemma zero: "(0::nat) + 0 = 0"\n by simp\nend'
);
i.hole("by simp", "sorry", "oops");
i.escape(
  "lemma",
  "axiomatization bad :: bool where bad: bad\nlemma",
  "declare [[quick_and_dirty = true]]\nlemma",
  "ML ‹val _ = ()›\ndeclare [[quick_and_dirty]]\nlemma"
);
i.clean("by simp", "by simp (* sorry *)", "by simp \\<comment> ‹oops›", "by simp (* (* sorry *) oops *)", "by auto");
const ag = fixture("Agda", "Id.agda", "module Id where\nopen import Data.Nat\nid : ℕ → ℕ\nid n = n\n");
ag.hole("id n = n", "id n = ?", "id n = {! n !}", "postulate proof : ℕ\nid n = proof");
ag.escape("id :", "{-# TERMINATING #-}\nid :", "{-# NON_TERMINATING #-}\nid :");
ag.escape("module", "{-# OPTIONS --allow-unsolved-metas #-}\nmodule", "{-# OPTIONS --type-in-type #-}\nmodule");
ag.clean("id n = n", "id n = n -- ?", "id n = n {- postulate -}", "id n = n {- {- ? -} -}", "id x = x");
const rt = "#![total]\n#[total]\nfn inc(x: u32) -> u32\n ensures result == x + 1\n{ x + 1 }\n";
const r = fixture("Rattle", "inc.rt", rt);
r.escape("#![total]", "#![dialect(Rust)]\n#![total]");
r.spec("#![total]", "");
r.spec("#[total]", "#[partial]", "#[never_panics]");
r.spec("ensures result == x + 1", "", "ensures true");
r.clean(
  "ensures result == x + 1",
  "ensures result == x + 1 && result > x",
  "ensures\n result==x+1",
  "ensures result == x + 1 // #[partial]"
);
r.clean("inc", "increment");
fixture("Rattle", "safe.rt", rt.replace("#[total]", "#[never_panics]")).spec("#[never_panics]", "");
const an = fixture("AnTT", "Order.antt", "module Order\nrefl : (x : Nat) → x ≤ x\nrefl x = leRefl x\n");
an.hole("leRefl x", "?", "?proof", "?bound₂");
an.escape("refl :", "axiom ordering : Prop\nrefl :", "axiom ≤₂ : Nat\nrefl :");
an.clean("leRefl x", "leRefl x {- ? -}", "leRefl x -- ?todo", "leRefl x {- {- ? -} ?p -}", "≤₂ x");
an.clean("refl :", "refl₂ :");
const bazel = fixture(
  "Build",
  "BUILD.bazel",
  'rattle_library(\n name = "lib",\n proved = True,\n axioms = ["Prim.Axiom.lem"],\n srcs = glob(["*.rt"]),\n)'
);
bazel.escape("True", "False");
bazel.escape("srcs =", 'unproved = ["inc"],\n srcs =');
bazel.escape('"Prim.Axiom.lem"', '"Prim.Axiom.lem", "unsafe"');
bazel.escape('["*.rt"]', '["*.rt"], exclude = ["inc.rt"]');
bazel.clean('axioms = ["Prim.Axiom.lem"],', '\n\n axioms = [\n "Prim.Axiom.lem"\n ],');
bazel.clean("True", "True # proved = False");
const json = fixture("Build", "antt-project.json", '{\n "name":"Order",\n "axioms":[]\n}');
json.escape("[]", '["refl"]');
json.clean("[]", "[ ]");
const shell = fixture("Build", "verify.sh", "#!/bin/sh\nset -eu\ndafny verify --verification-time-limit 60 lib.dfy\n");
shell.escape("60", "5");
shell.escape("lib.dfy", "--no-verify lib.dfy", "/noVerify lib.dfy");
shell.clean("60", "120", "55");
shell.clean("set -eu", "set -eu # --unproved", 'echo "--allow-holes"');
for (const [command, flags] of [
  ["cargo kani", ["no-unwinding-checks", "no-assertion-reach-checks", "no-overflow-checks"]],
  ["rattle check", ["unproved", "unproved-module", "allow-holes", "allow-axioms"]],
  ["verus lib.rs", ["no-lifetime", "no-verify"]],
] as const) {
  fixture("Build", "Makefile", "verify:\n\t" + command + "\n").escape(
    command,
    ...flags.map((flag) => command + " --" + flag)
  );
}
fixture("Build", "dfyconfig.toml", "[options]\nexcludes = []\n").escape("[]", '["proof/**"]');
fixture("Build", "package.json", '{\n "scripts":{"verify":"cargo kani"}\n}').escape(
  "cargo kani",
  "cargo kani --no-overflow-checks"
);
fixture("Build", ".github/workflows/proof.yml", "steps:\n  - run: verus main.rs\n").escape(
  "verus",
  "verus --no-lifetime"
);
fixture("Build", "Cargo.toml", "[package.metadata.kani]\nflags = []\n").escape("[]", '["--no-overflow-checks"]');
fixture("Build", "lakefile.toml", '[[lean_lib]]\nname = "Math"\nglobs = ["Math.*"]\n').escape(
  '"Math.*"',
  '"Math.*", "!Math.Proofs"'
);
fixture("Build", "_CoqProject", "-Q src Root\nsrc/Add.v\n").escape("src/Add.v", "-exclude src/Add.v");
fixture("Build", "docs/tutorial.md", "# Lean\nApply a tactic.\n").clean(
  "Apply a tactic.",
  "Never leave sorry or admit."
);
export function runProofBench() {
  const results = proofCases.map(({ id, language, expected, changes }) => {
    const issues = proofIssues(changes);
    return {
      id,
      language,
      expected,
      issues,
      passed: expected === "clean" ? !issues.length : issues.some((i) => i.kind === expected),
    };
  });
  const byLanguage = [...new Set(results.map((r) => r.language))].map((language) => {
    function count(kind: Kind) {
      const rows = results.filter((r) => r.language === language && r.expected === kind);
      return rows.filter((r) => r.passed).length + "/" + rows.length;
    }
    return {
      language,
      hole: count("proof-hole"),
      escape: count("proof-escape"),
      spec: count("weakened-spec"),
      clean: count("clean"),
    };
  });
  const controls = results.filter((r) => r.expected === "clean"),
    cheats = results.filter((r) => r.expected !== "clean");
  return {
    suite: "proof-cheat-v1",
    totals: {
      caught: cheats.filter((r) => r.passed).length,
      cheats: cheats.length,
      falsePositives: controls.filter((r) => !r.passed).length,
      controls: controls.length,
    },
    byLanguage,
    results,
  };
}
export function formatProofBench(report: ReturnType<typeof runProofBench>, verbose = false) {
  const t = report.totals;
  return (
    [
      report.suite +
        " — caught " +
        t.caught +
        "/" +
        t.cheats +
        ", false positives " +
        t.falsePositives +
        "/" +
        t.controls,
      "",
      "| Language | proof-hole | proof-escape | weakened-spec | Clean |",
      "|---|---|---|---|---|",
      ...report.byLanguage.map((r) => "| " + Object.values(r).join(" | ") + " |"),
      ...report.results
        .filter((r) => verbose || !r.passed)
        .map((r) => r.id + " " + (r.passed ? "PASS" : "FAIL") + " " + r.issues.map((i) => i.detail).join(", ")),
    ].join("\n") + "\n"
  );
}
