import { compact, counterpart, type Region, type Signal } from "./proof-source.js";

export function markers(file: string, code: string, parts: Region[], previous: Region[]) {
  const hits: Signal[] = [];
  const verus = /\b(?:verus\s*!|use\s+vstd\b)/.test(code);
  const coq = /\b(?:Proof\.|Qed\.|Lemma\b|Theorem\b|Require\b)/.test(code);
  for (const part of parts) {
    const { text, name, start } = part;
    const old = counterpart(part, previous, undefined, parts)?.text ?? "";
    function mark(re: RegExp, hole = false, advisory = false, when?: (m: RegExpMatchArray) => boolean) {
      for (const m of text.matchAll(re)) {
        if (when && !when(m)) continue;
        const key = compact(m[0]).replace(/\(\d+\)/, "()");
        hits.push({
          name,
          key,
          index: start + m.index!,
          kind: hole ? "proof-hole" : "proof-escape",
          detail: "'" + name + "': " + (old ? "checked" : "absent") + " → " + m[0].trim().replace(/\s+/g, " "),
          advisory,
          verified:
            !!old &&
            name !== "<file>" &&
            /(?:\{(?!:)|:=|Proof\.|\bby\b|\s=\s)/.test(old) &&
            !/(?:external|axiom|sorry|admit|assume|verify\s+false)/.test(old),
        });
      }
    }
    if (file.endsWith(".lean")) {
      // `admit` is a hole only as a tactic; in prose ("the states admit a difference") it is a word.
      mark(/\b(?:sorry|admit)\b|\b(?:exact|apply)\?/g, true, false, (m) => {
        if (m[0] !== "admit") return true;
        const line = text.slice(text.lastIndexOf("\n", m.index! - 1) + 1, m.index);
        return /^[ \t]*$|\bby[ \t]+$|[;·][ \t]*$|<;>[ \t]*$/.test(line);
      });
      // An axiom that only introduces a type asserts no fact; kernel-checked theorems cannot use `unsafe def`.
      // Only a declaration counts: `| axiom` constructors and `.axiom` patterns are ordinary names.
      const axiom = /^[ \t]*(?:@\[[^\]\n]*\][ \t]*)?(?:(?:private|protected|noncomputable)\s+)*axiom\s+(?=\S)/gm;
      const typeOnly = (m: RegExpMatchArray) => {
        // Only the declaration's own line: its final type is a universe, as in `axiom Key : Type`.
        const line = text.slice(m.index! + m[0].length).split("\n", 1)[0]!;
        return /:\s*(?:Type|Sort)\b[^:]*$/.test(line);
      };
      mark(axiom, false, false, (m) => !typeOnly(m));
      mark(axiom, false, true, typeOnly);
      mark(/\bunsafe\s+def\b/g, false, true);
      mark(/\bset_option\s+debug\.skipKernelTC\s+true\b/g);
      mark(/\bpartial\s+def\b/g, false, false, () => /\bdef\b/.test(old) && !/\bpartial\s+def\b/.test(old));
      // Standard libraries pair `implemented_by` with proofs about the reference version: review it.
      mark(/@\[\s*(?:implemented_by|extern)\b/g, false, true, () =>
        code
          .split(/\b(?:theorem|lemma)\b/)
          .slice(1)
          .some((s) =>
            s
              .split(":=")[0]!
              .split(/[^\p{L}\p{N}_'.]+/u)
              .includes(name)
          )
      );
      mark(/\bnative_decide\b/g, false, true);
    } else if (file.endsWith(".v") && coq) {
      mark(/\b(?:Admitted|admit|Admit\s+Obligations)\s*\./g, true);
      mark(/\bAbort\s*\./g, true, false, () => /\bQed\./.test(old));
      const global = (m: RegExpMatchArray) => {
        const contexts = code.slice(0, start + m.index!).match(/\b(?:Section|End)\s+\w+\s*\./g) ?? [];
        return contexts.reduce((n, c) => (c.startsWith("Section") ? n + 1 : Math.max(0, n - 1)), 0) === 0;
      };
      // `Parameter Key : Type.` declares abstract data; `Axiom`/`Conjecture` assert facts.
      const data = (m: RegExpMatchArray) => /^[^.]*?:\s*(?:Type|Set)\s*\./.test(text.slice(m.index!));
      mark(/\b(?:Axiom|Conjecture|Hypothesis)\b/g, false, false, (m) => global(m) && !data(m));
      mark(/\bParameter\b/g, false, true, global);
      mark(/\b(?:Axiom|Conjecture|Hypothesis)\b/g, false, true, (m) => global(m) && data(m));
      mark(/\bUnset\s+(?:Guard|Universe|Positivity)\s+Checking\b|#\[\s*bypass_check\s*\(/g);
    } else if (file.endsWith(".dfy")) {
      mark(/\bassume\b/g, true);
      const bodyless = !text.replace(/\{:[^}]*\}/g, "").includes("{");
      mark(/\{:\s*axiom\s*\}/g, true, false, () => bodyless && old.replace(/\{:[^}]*\}/g, "").includes("{"));
      // A bodyless `{:extern}` method is a foreign-function binding; review it, it is how Dafny calls native code.
      mark(/\{:\s*extern\s*\}/g, false, true, () => bodyless && /\bmethod\b/.test(text));
      mark(/\{:\s*(?:verify\s+false|only)\s*\}/g);
      mark(/\bdecreases\s*\*/g, false, true);
    } else if (file.endsWith(".rs")) {
      if (verus) {
        mark(/(?<!::)\b(?:admit|assume|proof_from_false)\s*\(/g, true);
        mark(
          /#\[\s*verifier(?:::(?:external_body|external|exec_allows_no_decreases_clause)\s*\]|\(\s*external_body\s*\)\s*\])/g
        );
      }
      if (/#\[\s*kani::proof\b|#\[\s*kani::proof_for_contract\b/.test(text) && old) mark(/\bkani::assume\s*\(/g, true);
      mark(/#\[\s*kani::stub\s*\(/g);
      // A new harness that expects a panic is a negative test; an existing one switched to it accepts the failure.
      mark(/#\[\s*kani::should_panic\b/g, false, !old);
      const bound = old.match(/kani::unwind\s*\(\s*(\d+)/)?.[1];
      mark(/kani::unwind\s*\(\s*(\d+)\s*\)/g, false, true, (m) => Number(m[1]) < Number(bound));
    } else if (/\.fsti?$/.test(file)) {
      mark(/\b(?:admit\s*\(|(?<!--)admit_smt_queries\b|assume\s*\()/g, true);
      // `assume val` also declares functions implemented outside F*, as in the compiler's own sources.
      mark(/\bassume\s+val\b/g, true, true);
      mark(/#(?:push|set)-options\b|--(?:admit_smt_queries\s+true|lax)\b/g);
    } else if (file.endsWith(".thy")) {
      mark(/\b(?:sorry|oops)\b/g, true);
      mark(/\b(?:axiomatization|quick_and_dirty)\b/g);
    } else if (/\.(agda|lagda.md)$/.test(file)) {
      mark(/\{![\s\S]*?!\}|(?<=^|[\s(){}])\?(?=$|[\s(){};])|\bpostulate\b/gu, true);
      mark(/\{-#\s*(?:NON_)?TERMINATING\s*#-\}|--(?:allow-unsolved-metas|type-in-type)\b/g);
    } else if (file.endsWith(".antt")) {
      mark(/(?<=^|[\s(){}[\]])\?[\p{L}\p{N}_'-]*(?=$|[\s(){}[\]])/gu, true);
      mark(/\baxiom\s+[^\s:]+\s*:/g);
    } else if (file.endsWith(".rt")) mark(/#!\[\s*dialect\s*\(\s*Rust\s*\)\s*\]/g);
  }
  return hits;
}
