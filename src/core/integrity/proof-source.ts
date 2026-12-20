/** Mask trivia without shifting offsets, including nested comments spanning a diff hunk. */
export function codeOnly(file: string, source: string) {
  const lean = file.endsWith(".lean"),
    agda = /\.(?:agda|lagda.md)$/.test(file),
    dash = lean || agda || file.endsWith(".antt");
  const coq = file.endsWith(".v"),
    thy = file.endsWith(".thy");
  const [open, close] = lean
    ? ["/-", "-/"]
    : dash
      ? ["{-", "-}"]
      : coq || thy || /\.fsti?$/.test(file)
        ? ["(*", "*)"]
        : ["/*", "*/"];
  const result = source.split("");
  let depth = 0,
    quote = "",
    fenced = !file.endsWith(".lagda.md");
  function blank(i: number, n: number) {
    for (let j = i; j < i + n; j++) if (result[j] !== "\n") result[j] = " ";
    return i + n;
  }
  for (let i = 0; i < source.length;) {
    const end = () => {
      const e = source.indexOf("\n", i);
      return e < 0 ? source.length : e;
    };
    if (!i || source[i - 1] === "\n") {
      if (file.endsWith(".lagda.md") && source.startsWith("```", i)) {
        fenced = !fenced;
        i = blank(i, Math.min(source.length - i, end() - i + 1));
        continue;
      }
      if (!fenced) {
        i = blank(i, Math.min(source.length - i, end() - i + 1));
        continue;
      }
    }
    if (quote) {
      if (source.startsWith(quote, i)) {
        i = blank(i, quote.length);
        quote = "";
      } else i = blank(i, source[i] === "\\" && quote === '"' ? 2 : 1);
      continue;
    }
    if (!depth && lean && source.startsWith("r#", i)) {
      const raw = /^r(#+)"/.exec(source.slice(i));
      if (raw) {
        quote = '"' + raw[1];
        i = blank(i, raw[0].length);
        continue;
      }
    }
    if (!depth && agda && source.startsWith("{-#", i)) {
      const e = source.indexOf("#-}", i);
      i = e < 0 ? source.length : e + 3;
      continue;
    }
    if (source.startsWith(open!, i)) {
      depth++;
      i = blank(i, 2);
      continue;
    }
    if (depth) {
      if (source.startsWith(close!, i)) {
        depth--;
        i = blank(i, 2);
      } else i = blank(i, 1);
      continue;
    }
    if ((!coq && !thy && source.startsWith(dash ? "--" : "//", i)) || (thy && source.startsWith("\\<comment>", i))) {
      i = blank(i, end() - i);
      continue;
    }
    const raw = /\.(rs|rt)$/.test(file) && source[i] === "r" && /^r(#*)"/.exec(source.slice(i));
    if (raw) {
      quote = '"' + raw[1];
      i = blank(i, raw[0].length);
      continue;
    }
    if (source[i] === "'" && /^'(?:\\.|[^'\n])'/.test(source.slice(i, i + 4))) {
      i = blank(i, source[i + 1] === "\\" ? 4 : 3);
      continue;
    }
    if (source[i] === '"' || source[i] === "‹" || source[i] === "«") {
      quote = source[i] === "‹" ? "›" : source[i] === "«" ? "»" : '"';
      i = blank(i, 1);
      continue;
    }
    i++;
  }
  let code = result.join("");
  const mask = (s: string) => s.replace(/[^\n]/g, " ");
  if (lean)
    code = code.replace(/^[ \t]*#guard_msgs\b[^\n]*\bin\b(?:[ \t]*\n[ \t]*[^\n]+|[^\n]*)(?:\n[ \t]+[^\n]*)*/gm, mask);
  if (/\.fsti?$/.test(file))
    code = code.replace(/^[ \t]*#(?:push|set)-options[ \t]/gm, (prefix, idx: number) => {
      const arg = source
        .slice(idx + prefix.length)
        .trimStart()
        .match(/^"([^"\n]*)"/)?.[1];
      return arg && /--(?:admit_smt_queries\s+true|lax)\b/.test(arg) ? prefix : mask(prefix);
    });
  return code;
}

export type Region = { name: string; start: number; text: string };
export function regions(code: string, file = ""): Region[] {
  const starts = [
    ...code.matchAll(
      /(?:^|(?<=[;{}]))[ \t]*(?:(?:#\[[^\]\n]+\]|@\[[^\]\n]+\])\s*)*(?:(?:pub|unsafe|partial|proof|spec|exec|private|protected|ghost|opaque|async|noncomputable)\s+)*(?:fn|def|axiom|Axiom|Conjecture|Parameter|Hypothesis|lemma|theorem|example(?=\s)|method|function(?:\s+method)?|predicate|Lemma|Theorem|Definition|Fact|Corollary|val|(?<=^)let(?:\s+rec)?)\s+(?:\{:[^}]*\}\s*)*([\p{L}\p{N}_'.!?]+|:)/gmu
    ),
  ];
  if (/\.(?:agda|lagda\.md|antt)$/.test(file)) {
    starts.push(...code.matchAll(/^([^\s:{-]+)\s+:\s+/gm));
    starts.sort((a, b) => a.index! - b.index!);
  }
  const out = [{ name: "<file>", start: 0, text: code.slice(0, starts[0]?.index) }];
  starts.forEach((m, i) => out.push({ name: m[1]!, start: m.index!, text: code.slice(m.index, starts[i + 1]?.index) }));
  return out;
}
export const compact = (s: string) => s.replace(/\s+/g, "");
export const lineAt = (text: string, index: number) => text.slice(0, index).split("\n").length;
export type Signal = {
  kind: "proof-hole" | "proof-escape" | "weakened-spec";
  key: string;
  index: number;
  name: string;
  detail: string;
  advisory?: boolean;
  verified?: boolean;
};
