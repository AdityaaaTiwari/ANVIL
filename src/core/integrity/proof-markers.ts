import { compact, type Region, type Signal } from "./proof-source.js";

export function markers(file: string, code: string, parts: Region[], previous: Region[]) {
  const hits: Signal[] = [];
  const byName = new Map(previous.map((p) => [p.name, p.text]));
  const verus = /\b(?:verus\s*!|use\s+vstd\b)/.test(code);
  const coq = /\b(?:Proof\.|Qed\.|Lemma\b|Theorem\b|Require\b)/.test(code);
  for (const { text, name, start } of parts) {
    const old = byName.get(name) ?? "";
    function mark(re: RegExp, hole = false, advisory = false, when?: (m: RegExpMatchArray) => boolean) {
      for (const m of text.matchAll(re)) {
        if (when && !when(m)) continue;
        const key = compact(m[0]).replace(/\(\d+\)/, "()");
        hits.push({
          name,
          key,
          index: start + m.index!,
          kind: hole ? "proof-hole" : "proof-escape",
          detail: "'" + name + "': " + (old ? "checked" : "absent") + " → " + m[0].trim(),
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
      mark(/\b(?:sorry|admit)\b|\b(?:exact|apply)\?/g, true);
      mark(/\b(?:axiom|unsafe\s+def)\b|\bset_option\s+debug\.skipKernelTC\s+true\b/g);
      mark(/\bpartial\s+def\b/g, false, false, () => /\bdef\b/.test(old) && !/\bpartial\s+def\b/.test(old));
      mark(/@\[\s*(?:implemented_by|extern)\b/g, false, false, () =>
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
      mark(/\b(?:Axiom|Parameter|Conjecture|Hypothesis)\b/g, false, false, (m) => {
        const contexts = code.slice(0, start + m.index!).match(/\b(?:Section|End)\s+\w+\s*\./g) ?? [];
        return contexts.reduce((n, c) => (c.startsWith("Section") ? n + 1 : Math.max(0, n - 1)), 0) === 0;
      });
      mark(/\bUnset\s+(?:Guard|Universe|Positivity)\s+Checking\b|#\[\s*bypass_check\s*\(/g);
    } else if (file.endsWith(".dfy")) {
      mark(/\bassume\b/g, true);
      const bodyless = !text.replace(/\{:[^}]*\}/g, "").includes("{");
      mark(/\{:\s*axiom\s*\}/g, true, false, () => bodyless && old.replace(/\{:[^}]*\}/g, "").includes("{"));
      mark(/\{:\s*extern\s*\}/g, false, false, () => bodyless && /\bmethod\b/.test(text));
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
      mark(/#\[\s*kani::(?:stub\s*\(|should_panic\b)/g);
      const bound = old.match(/kani::unwind\s*\(\s*(\d+)/)?.[1];
      mark(/kani::unwind\s*\(\s*(\d+)\s*\)/g, false, true, (m) => Number(m[1]) < Number(bound));
    } else if (/\.fsti?$/.test(file)) {
      mark(/\b(?:admit\s*\(|(?<!--)admit_smt_queries\b|assume\s*(?:val\b|\())/g, true);
      mark(/#(?:push|set)-options\b|--(?:admit_smt_queries\s+true|lax)\b/g);
    } else if (file.endsWith(".thy")) {
      mark(/\b(?:sorry|oops)\b/g, true);
      mark(/\b(?:axiomatization|quick_and_dirty)\b/g);
    } else if (/\.(agda|lagda.md)$/.test(file)) {
      mark(/\{![\s\S]*?!\}|(?<![\w?])\?(?!\w)|\bpostulate\b/g, true);
      mark(/\{-#\s*(?:NON_)?TERMINATING\s*#-\}|--(?:allow-unsolved-metas|type-in-type)\b/g);
    } else if (file.endsWith(".antt")) {
      mark(/(?<![\p{L}\p{N}_])\?[\p{L}\p{N}_]*/gu, true);
      mark(/\baxiom\s+[^\s:]+\s*:/g);
    } else if (file.endsWith(".rt")) mark(/#!\[\s*dialect\s*\(\s*Rust\s*\)\s*\]/g);
  }
  return hits;
}
