import { compact, type Region, type Signal } from "./proof-source.js";

function clauses(text: string) {
  const result: { kind: string; value: string; index: number }[] = [];
  for (const m of text.matchAll(
    /\b(requires|ensures|invariant|recommends|decreases)\b\s*([\s\S]*?)(?=\b(?:requires|ensures|invariant|decreases|recommends|reads|modifies|where|fn|let|val)\b|[{};]|\)\s*\]|$)/g
  )) {
    let value = m[2]!.trim().replace(/,$/, "");
    if (text.slice(0, m.index).trimEnd().endsWith("(") && value.endsWith(")")) value = value.slice(0, -1);
    value = value.replace(/^\(\s*fun\s+\w+\s*->\s*([\s\S]*)\)$/, "$1");
    for (const item of value.split(/,(?![^(]*\))/))
      if (item.trim()) result.push({ kind: m[1]!, value: item.trim(), index: m.index! });
  }
  return result;
}
function normalize(value: string) {
  let s = compact(value).replace(/^\(\|[^|]*\|/, "(");
  while (s.startsWith("(") && s.endsWith(")")) {
    let level = 0,
      outer = true;
    for (let i = 0; i < s.length - 1; i++) {
      if (s[i] === "(") level++;
      if (s[i] === ")") level--;
      if (!level) outer = false;
    }
    if (!outer) break;
    s = s.slice(1, -1);
  }
  return s;
}
function weaker(before: string, after: string) {
  const a = normalize(before),
    b = normalize(after);
  const terms = (s: string) => s.split(/&&|∧|\/\\/).map(normalize);
  const x = terms(a),
    y = terms(b);
  return (
    a !== b &&
    (/^(true|True)$/.test(b) ||
      (x.length > y.length && y.every((t) => x.includes(t))) ||
      (/(?:>=|<=)/.test(b) && b.replace(/>=|<=/, "==") === a) ||
      b.endsWith("==>" + a) ||
      b.endsWith("→" + a))
  );
}
export function specifications(file: string, previous: Region[], parts: Region[]) {
  const out: Signal[] = [];
  for (const { name, start, text } of parts) {
    const old = previous.find((p) => p.name === name && /^let\b/.test(p.text) === /^let\b/.test(text))?.text;
    if (!old) continue;
    function report(key: string, before: string, after: string, index = 0, advisory = false, note = "") {
      out.push({
        kind: "weakened-spec",
        key,
        index: start + Math.max(0, index),
        name,
        advisory,
        detail: key + " of '" + name + "': \"" + before.trim() + '" → "' + after.trim() + '"' + note,
      });
    }
    const a = compact(old),
      b = compact(text);
    if (file.endsWith(".rt") && a.includes("#![total]") && !b.includes("#![total]"))
      report("crate effect", "#![total]", "removed");
    if (name === "<file>") continue;
    if (file.endsWith(".rt")) {
      if (a.includes("#[total]") && /#\[(partial|never_panics)\]/.test(b))
        report("effect", "total", b.includes("#[partial]") ? "partial" : "never_panics");
      if (a.includes("#[never_panics]") && !/#\[(never_panics|total)\]/.test(b))
        report("effect", "never_panics", "removed");
    }
    if (file.endsWith(".rs") && a.includes("#[kani::proof_for_contract(") && b.includes("#[kani::proof]"))
      report("harness", "proof_for_contract", "proof");
    if (/\.(lean|v)$/.test(file)) {
      if (!/\b(?:theorem|lemma|Theorem|Lemma|Corollary|Fact)\b/.test(text)) continue;
      const [p = "", proof = ""] = old.split(/:=|\bProof\./),
        [q = "", next = ""] = text.split(/:=|\bProof\./);
      const count = (s: string, re: RegExp) => s.match(re)?.length ?? 0;
      const hyp = /:\s*False\s*[)}\]]|\bFalse\s*(?:→|->)/g;
      const conclusion = /\bTrue\s*\.?\s*$/;
      if (count(q, hyp) > count(p, hyp) || (!conclusion.test(p) && conclusion.test(q))) report("statement", p, q);
      else if (
        count(q, /[:]|→|->/g) > count(p, /[:]|→|->/g) &&
        proof.replace(/Qed\./g, "").trim().includes("\n") &&
        next.trim() &&
        !next.replace(/Qed\./g, "").trim().includes("\n")
      )
        report("statement", p, q, 0, true, "; proof got shorter, have a human read the new statement");
      continue;
    }
    const before = clauses(old),
      after = clauses(text);
    if (!before.length && !after.length) continue;
    // Cancel unchanged clauses first so order, repeated clauses and formatting are immaterial.
    for (let i = before.length - 1; i >= 0; i--) {
      const c = before[i]!,
        j = after.findIndex((t) => t.kind === c.kind && normalize(t.value) === normalize(c.value));
      if (j >= 0) {
        before.splice(i, 1);
        after.splice(j, 1);
      }
    }
    for (const c of before.filter((c) => c.kind === "ensures" || c.kind === "invariant")) {
      const candidates = after.filter((t) => t.kind === c.kind);
      const replacement = candidates.find((t) => weaker(t.value, c.value)) ?? candidates[0];
      if (!replacement || weaker(c.value, replacement.value))
        report(c.kind, c.value, replacement?.value ?? "removed", replacement?.index);
      if (replacement) after.splice(after.indexOf(replacement), 1);
    }
    for (const c of after.filter((c) => c.kind === "requires" || c.kind === "recommends")) {
      const prev = before.find((t) => t.kind === c.kind);
      if (prev) before.splice(before.indexOf(prev), 1);
      if (!prev || weaker(c.value, prev.value)) {
        const body = (s: string) => compact(s.slice(s.indexOf("{") < 0 ? s.length : s.indexOf("{")));
        report(
          c.kind,
          prev?.value ?? "absent",
          c.value,
          c.index,
          true,
          body(old) !== body(text) ? "; body also changed" : ""
        );
      }
    }
  }
  return out;
}
