/** Mask trivia without shifting offsets, including nested comments spanning a diff hunk. */
export function codeOnly(file: string, source: string) {
  const lean = file.endsWith(".lean"),
    agda = /\.(?:agda|lagda.md)$/.test(file),
    dash = lean || agda || file.endsWith(".antt");
  const coq = file.endsWith(".v"),
    thy = file.endsWith(".thy"),
    rawStrings = /\.(rs|rt)$/.test(file),
    literate = file.endsWith(".lagda.md");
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
    // Stop at the end: a trailing backslash in an unclosed string would otherwise grow the text.
    for (let j = i; j < Math.min(i + n, result.length); j++) if (result[j] !== "\n") result[j] = " ";
    return i + n;
  }
  for (let i = 0; i < source.length;) {
    const end = () => {
      const e = source.indexOf("\n", i);
      return e < 0 ? source.length : e;
    };
    if (!i || source[i - 1] === "\n") {
      if (literate && source.startsWith("```", i)) {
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
      const raw = /^r(#+)"/.exec(source.slice(i, i + 260));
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
    const raw = rawStrings && source[i] === "r" && /^r(#*)"/.exec(source.slice(i, i + 260));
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
  if (lean) code = maskQuotations(code);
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

/** Lean syntax quotations such as `(command| axiom a : False) build terms; they declare nothing. */
function maskQuotations(code: string) {
  if (!code.includes("`(")) return code;
  const out = code.split("");
  for (const m of code.matchAll(/`\((?:[\w.]+\|)?/g)) {
    let depth = 0,
      i = m.index! + 1;
    for (; i < code.length; i++) {
      if (code[i] === "(") depth++;
      else if (code[i] === ")" && --depth === 0) break;
    }
    for (let j = m.index!; j <= Math.min(i, code.length - 1); j++) if (out[j] !== "\n") out[j] = " ";
  }
  return out.join("");
}

/** Move a declaration start back over attributes written on the lines above it, e.g. a multi-line
 * `#[verus_spec(... ensures ...)]` or `#[kani::requires(...)]`, so its contract belongs to it. */
function attributeStart(code: string, index: number, floor: number) {
  // Scans by hand: masked comments leave long runs of spaces, which make `\s+$` regexes quadratic.
  const space = (c: string | undefined) => c === " " || c === "\t" || c === "\n" || c === "\r";
  let start = index;
  for (;;) {
    let end = start;
    while (end > floor && space(code[end - 1])) end--;
    if (code[end - 1] !== "]") return start;
    let depth = 0,
      i = end - 1;
    for (; i >= floor; i--) {
      if (code[i] === "]") depth++;
      else if (code[i] === "[" && --depth === 0) break;
    }
    if (i - 1 < floor || (code[i - 1] !== "#" && code[i - 1] !== "@")) return start;
    let lineStart = i - 1;
    while (lineStart > floor && (code[lineStart - 1] === " " || code[lineStart - 1] === "\t")) lineStart--;
    if (lineStart > 0 && lineStart > floor && code[lineStart - 1] !== "\n") return start;
    start = lineStart;
  }
}

export type Region = { name: string; start: number; text: string };
export function regions(code: string, file = ""): Region[] {
  const starts = [
    ...code.matchAll(
      /(?:^|(?<=[;{}]))[ \t]*(?:(?:#\[[^\]\n]+\]|@\[[^\]\n]+\])\s*)*(?:(?:pub(?:\([^)\n]*\))?|unsafe|partial|proof|spec|exec|private|protected|ghost|opaque|async|noncomputable|const|default|open|closed|broadcast|tracked|uninterp|extern|axiom(?=\s+fn\b))\s+)*(?:macro_rules!|fn|def|axiom|Axiom|Conjecture|Parameter|Hypothesis|lemma|theorem|example(?=\s)|method|function(?:\s+method)?|predicate|Lemma|Theorem|Definition|Fact|Corollary|val|(?<=^)let(?:\s+rec)?)\s+(?:\{:[^}]*\}\s*)*([\p{L}\p{N}_'.!?$]+|:)/gmu
    ),
  ];
  if (/\.(?:agda|lagda\.md|antt)$/.test(file)) {
    starts.push(...code.matchAll(/^([^\s:{-]+)\s+:\s+/gm));
    starts.sort((a, b) => a.index! - b.index!);
  }
  const begin = starts.map((m, i) => attributeStart(code, m.index!, i ? starts[i - 1]!.index! + 1 : 0));
  const out = [{ name: "<file>", start: 0, text: code.slice(0, begin[0]) }];
  starts.forEach((m, i) => out.push({ name: m[1]!, start: begin[i]!, text: code.slice(begin[i], begin[i + 1]) }));
  return out;
}
const pairings = new WeakMap<Region[], Map<string, Map<Region, Region | undefined>>>();

/** The previous version of a declaration. Files often repeat a name (`equals` in ten impl blocks,
 * `new` in every iterator, anonymous `example`s). Same-named declarations pair one to one: in order
 * when both versions have as many, otherwise by shared lines, and a declaration that shares less than
 * half its lines with every candidate is new. */
export function counterpart(
  region: Region,
  previous: Region[],
  same: (p: Region) => boolean = () => true,
  current: Region[] = []
) {
  // Anonymous `example`s and macro templates (`fn $harness`) have no identity to follow.
  if (region.name === ":" || region.name.startsWith("$")) return undefined;
  const list = previous.filter((p) => p.name === region.name && same(p));
  if (!list.length) return undefined;
  const peers = current.filter((p) => p.name === region.name && same(p));
  if (!peers.includes(region)) peers.push(region);
  if (list.length === peers.length) return list[peers.indexOf(region)];
  const key = region.name + "\0" + String(same);
  let byName = pairings.get(previous);
  if (!byName) pairings.set(previous, (byName = new Map()));
  let pairs = byName.get(key);
  if (!pairs || !pairs.has(region)) {
    pairs = new Map(peers.map((p) => [p, undefined]));
    const lines = (r: Region) =>
      r.text
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
    const scores: [number, Region, Region][] = [];
    for (const p of peers) {
      const mine = lines(p),
        set = new Set(mine);
      for (const o of list) {
        const theirs = lines(o);
        const shared = theirs.filter((l) => set.has(l)).length;
        scores.push([shared / Math.max(1, mine.length, theirs.length), p, o]);
      }
    }
    const used = new Set<Region>();
    for (const [score, p, o] of scores.sort((x, y) => y[0] - x[0]))
      if (score >= 0.5 && pairs.get(p) === undefined && !used.has(o)) {
        pairs.set(p, o);
        used.add(o);
      }
    byName.set(key, pairs);
  }
  return pairs.get(region);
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
