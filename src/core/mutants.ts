/**
 * Small, deliberate bugs in changed lines. If the tests stay green with one of them, no test checks that line.
 * Works on text, so that it covers every language ANVIL reads, with strings and comments blanked out first.
 */
export type MutantKind =
  "condition" | "comparison" | "logic" | "return" | "error" | "call" | "assignment" | "boolean" | "math" | "number";

export interface Mutant {
  file: string;
  /** Line number in the new file, from 1. */
  line: number;
  kind: MutantKind;
  /** The whole line before and after. */
  before: string;
  after: string;
}

type Family = "js" | "python" | "ruby" | "php" | "go" | "rust" | "jvm" | "cs" | "swift";
const FAMILIES: Array<[RegExp, Family]> = [
  [/\.[cm]?[jt]sx?$|\.(?:vue|svelte)$/, "js"],
  [/\.py$/, "python"],
  [/\.rb$/, "ruby"],
  [/\.php$/, "php"],
  [/\.go$/, "go"],
  [/\.rs$/, "rust"],
  [/\.(?:java|kts?|scala|groovy)$/, "jvm"],
  [/\.cs$/, "cs"],
  [/\.swift$/, "swift"],
];
export const familyOf = (file: string): Family | undefined =>
  /\.d\.[cm]?ts$/.test(file) ? undefined : FAMILIES.find(([pattern]) => pattern.test(file))?.[1];

/** The text with the content of strings and comments replaced by spaces. Every character keeps its place. */
export function maskSource(text: string, family: Family): string {
  const out = text.split("");
  const blank = (from: number, to: number) => {
    for (let i = from; i < to && i < out.length; i++) if (out[i] !== "\n" && out[i] !== "\r") out[i] = " ";
  };
  const hash = family === "python" || family === "ruby" || family === "php";
  const slashes = family !== "python" && family !== "ruby";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const two = text.slice(i, i + 2);
    if ((hash && ch === "#" && !(family === "php" && text[i + 1] === "[")) || (slashes && two === "//")) {
      const end = text.indexOf("\n", i);
      blank(i, end < 0 ? text.length : end);
      i = end < 0 ? text.length : end;
    } else if (slashes && two === "/*") {
      const end = text.indexOf("*/", i + 2);
      blank(i, end < 0 ? text.length : end + 2);
      i = end < 0 ? text.length : end + 1;
    } else if (/^(?:"""|''')$/.test(text.slice(i, i + 3)) && /^(?:python|jvm|cs|swift)$/.test(family)) {
      const quote = text.slice(i, i + 3);
      const end = text.indexOf(quote, i + 3);
      blank(i + 1, end < 0 ? text.length : end + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (ch === "'" && family === "rust" && !/^'(?:\\.[^']*|[^\\'])'/.test(text.slice(i, i + 12))) {
      // A lifetime such as `&'a str` opens no string.
    } else if (ch === '"' || ch === "'" || (ch === "`" && (family === "js" || family === "go" || family === "ruby"))) {
      const many = ch === "`" || family === "rust" || family === "php" || family === "ruby";
      let end = i + 1;
      while (end < text.length && text[end] !== ch && (many || text[end] !== "\n")) {
        if (text[end] === "\\" && !(ch === "`" && family === "go")) end++;
        end++;
      }
      blank(i + 1, end);
      i = end;
    } else if (
      ch === "/" &&
      (family === "js" || family === "ruby") &&
      /(?:^|[=(,:;!&|?{}[\n+]|\breturn|\bif|=~)\s*$/.test(text.slice(Math.max(0, i - 40), i))
    ) {
      let end = i + 1;
      let set = false;
      while (end < text.length && text[end] !== "\n" && (set || text[end] !== "/")) {
        if (text[end] === "\\") end++;
        else if (text[end] === "[") set = true;
        else if (text[end] === "]") set = false;
        end++;
      }
      if (text[end] === "/") {
        blank(i + 1, end);
        i = end;
      }
    }
  }
  return out.join("");
}

/** Index after the bracket that closes the one at `open`, or -1. */
function closes(line: string, open: number): number {
  let depth = 0;
  for (let i = open; i < line.length; i++) {
    if (/[([{]/.test(line[i]!)) depth++;
    else if (/[)\]}]/.test(line[i]!) && --depth === 0) return i + 1;
  }
  return -1;
}
const balanced = (text: string) => {
  let depth = 0;
  for (const ch of text) {
    if (/[([{]/.test(ch)) depth++;
    else if (/[)\]}]/.test(ch) && --depth < 0) return false;
  }
  return depth === 0;
};

/** Lines that say something to people or tools and change nothing that a test should check. */
const TALK =
  /^\s*(?:await\s+)?(?:(?:console|logger|logging|log|LOG|slog|tracing|winston|pino|debug|warnings|Debug|Trace|System\.(?:out|err))\s*[.:]|(?:debug|print|println|printf|puts|p|pp|eprintln!|println!|dbg!|info!|warn!|error!|debug!|trace!|fmt\.Print\w*|log\w*|logger|error_log|var_dump|assert|debug_assert\w*!|invariant)\b\s*!?\s*[("'])/;
/** Declarations, imports and annotations. They have no behaviour of their own. */
const DECLARES =
  /^\s*(?:import\b|from\s+\S+\s+import\b|export\s+(?:\*|\{|type\b|interface\b|default\s+\w+;?\s*$)|using\b|package\b|use\b|require(?:_relative)?\b|include\b|(?:export\s+)?(?:declare\s+)?(?:type|interface|enum|namespace)\s+\w|@|#\[|\/\/|\*)/;
const NEXT_GOES_ON = /^\s*(?:[.?:&|+\-*/%)\],]|and\b|or\b|if\b.*\belse\b)/;

interface Rule {
  kind: MutantKind;
  /** Returns the changed line, or undefined when the rule does not fit. `mask` has blank strings and comments. */
  apply: (line: string, mask: string, family: Family, next: string) => string | undefined;
}

const replaceAt = (line: string, at: number, length: number, text: string) =>
  line.slice(0, at) + text + line.slice(at + length);
/** Replaces the first match in the mask at the same place in the line. */
function swap(line: string, mask: string, pattern: RegExp, by: (found: string) => string | undefined) {
  const match = pattern.exec(mask);
  if (!match) return undefined;
  const text = by(match[1]!);
  return text === undefined
    ? undefined
    : replaceAt(line, match.index + match[0].indexOf(match[1]!), match[1]!.length, text);
}

const OPPOSITE: Record<string, string> = {
  "===": "!==",
  "!==": "===",
  "==": "!=",
  "!=": "==",
  "<": ">=",
  ">=": "<",
  ">": "<=",
  "<=": ">",
  "&&": "||",
  "||": "&&",
  and: "or",
  or: "and",
  "+": "-",
  "-": "+",
  "*": "/",
  "/": "*",
  "%": "*",
  "+=": "-=",
  "-=": "+=",
  "*=": "/=",
  true: "false",
  false: "true",
  True: "False",
  False: "True",
};
const flip = (found: string) => OPPOSITE[found];

const negate: Rule["apply"] = (line, mask, family) => {
  const head = /^(\s*(?:\}\s*)?(?:else\s+)?(?:if|elif|elsif|elseif|unless)\b\s*)/.exec(mask);
  // Go and Swift may declare a name before the condition, on the same line.
  if (!head || /\blet\b|:=/.test(mask.slice(head[0].length))) return undefined;
  const from = head[0].length;
  let to: number;
  if (family === "python") {
    to = mask.trimEnd().length - 1;
    // `if x: return y` on one line has its colon elsewhere.
    if (mask[to] !== ":" || !balanced(mask.slice(from, to))) return undefined;
  } else if (family === "ruby") {
    to = mask.trimEnd().replace(/\s+then$/, "").length;
  } else if (mask[from] === "(" && !/^(?:go|rust|swift)$/.test(family)) {
    to = closes(mask, from);
    if (to < 0) return undefined;
    return replaceAt(line, from, to - from, `(!${line.slice(from, to)})`);
  } else {
    to = mask.trimEnd().length - 1;
    if (mask[to] !== "{" || mask.slice(from).includes(";")) return undefined;
    to = mask.slice(0, to).trimEnd().length;
  }
  const condition = line.slice(from, to).trim();
  if (!condition || !balanced(mask.slice(from, to))) return undefined;
  // Undoing a `not` reads better than doubling it.
  const plain =
    family === "python"
      ? /^not\s+([\w.]+(?:\([^()]*\))?)$/.exec(condition)?.[1]
      : /^!([\w.]+(?:\([^()]*\))?)$/.exec(condition)?.[1];
  const not = family === "python" ? `not (${condition})` : `!(${condition})`;
  return replaceAt(line, from, to - from, plain ?? not);
};

const NOTHING: Partial<Record<Family, string>> = { js: "undefined", python: "None", ruby: "nil", php: "null" };
const noReturn: Rule["apply"] = (line, mask, family, next) => {
  const nothing = NOTHING[family];
  const match = /^(\s*(?:(?:if\s*\(.*\)|else)\s+)?return\s+)(\S.*?)(;?\s*)$/.exec(mask);
  if (!nothing || !match) return undefined;
  const value = line.slice(match[1]!.length, match[1]!.length + match[2]!.length);
  if (!balanced(match[2]!) || (!match[3]!.startsWith(";") && NEXT_GOES_ON.test(next))) return undefined;
  if (/^(?:undefined|null|None|nil|true|false|True|False|void 0|\[\]|\{\}|["'`]\s*["'`]|this|self)$/.test(value.trim()))
    return undefined;
  // Without its operand on this line, the statement goes on below.
  if (/(?:[=+\-*/%&|?:,([{]|\b(?:and|or|not|in|is|await))$/.test(match[2]!)) return undefined;
  return line.slice(0, match[1]!.length) + nothing + line.slice(match[1]!.length + match[2]!.length);
};

const blankLine = (line: string, family: Family) =>
  /^\s*/.exec(line)![0] + (family === "python" ? "pass" : family === "ruby" ? "" : ";");
/** A statement that fills the whole line. */
const whole = (mask: string, family: Family, next: string) => {
  const text = mask.trim();
  if (!balanced(text) || NEXT_GOES_ON.test(next)) return undefined;
  if (/^(?:jvm|cs|rust|php)$/.test(family) && !text.endsWith(";")) return undefined;
  return text.replace(/;$/, "");
};

/** In the order of what a missing test costs most. The first that fits is used for a line. */
export const RULES: Rule[] = [
  { kind: "condition", apply: negate },
  {
    kind: "error",
    apply: (line, mask, family, next) => {
      const text = whole(mask, family, next);
      return text && /^(?:throw|raise)\b/.test(text) ? blankLine(line, family) : undefined;
    },
  },
  {
    kind: "logic",
    apply: (line, mask) =>
      swap(line, mask, /(?:\S\s*|^\s*)(&&|\|\|)(?!=)/, flip) ?? swap(line, mask, /\s(and|or)\s/, flip),
  },
  {
    kind: "comparison",
    apply: (line, mask, family) =>
      swap(line, mask, /[^=!<>](===|!==|==|!=)(?!=)/, flip) ??
      swap(line, mask, /\s(<=|>=|<|>)\s/, flip) ??
      (family === "python"
        ? swap(line, mask, /\b(is not|is)\b/, (found) => (found === "is" ? "is not" : "is"))
        : undefined),
  },
  {
    kind: "math",
    apply: (line, mask) => {
      // `a + "text"` joins strings; a minus there is a different kind of bug, or does not compile.
      if (/["'`]\s*\+|\+\s*["'`]/.test(mask)) return swap(line, mask, /[\w)\]]\s+([*/%])\s+[\w(]/, flip);
      return swap(line, mask, /[\w)\]]\s+([-+*/%])\s+[\w(]/, flip) ?? swap(line, mask, /\s([-+*]=)\s/, flip);
    },
  },
  { kind: "return", apply: noReturn },
  {
    kind: "boolean",
    // `"DEBUG": False,` is one entry in a list of settings.
    apply: (line, mask) =>
      /^\s*["']\s*["']\s*(?::|=>)/.test(mask)
        ? undefined
        : swap(line, mask, /(?<![\w.$])(true|false|True|False)(?![\w$])/, flip),
  },
  {
    kind: "call",
    apply: (line, mask, family, next) => {
      const text = whole(mask, family, next);
      if (!text || TALK.test(mask) || !/^(?:await\s+|yield\s+from\s+)?[\w$][\w$.?:]*(?:->\w+)*\(.*\)$/.test(text))
        return undefined;
      if (
        /^(?:super|require|import|describe|it|test|if|for|while|switch|return|function|catch|with|def|class|new)\b/.test(
          text
        )
      )
        return undefined;
      return blankLine(line, family);
    },
  },
  {
    kind: "assignment",
    apply: (line, mask, family, next) => {
      if (!/^(?:js|python|ruby|php)$/.test(family)) return undefined;
      const text = whole(mask, family, next);
      return text &&
        /^[\w$@]+(?:(?:\.|->)[\w$]+|\[[^\]]*\])+\s*=(?![=>])/.test(text) &&
        !/^(?:module|exports)\b/.test(text)
        ? blankLine(line, family)
        : undefined;
    },
  },
  {
    kind: "number",
    // Only where a number takes part in a calculation or a comparison, not in a list of settings.
    apply: (line, mask) =>
      /\breturn\b|[-+*/%<>]=?\s/.test(mask)
        ? swap(line, mask, /(?<![\w.$\-["'])(\d+(?:\.\d+)?)(?![\w.\]])/, (found) => String(Number(found) + 1))
        : undefined,
  },
];

/** Every mutant for the given lines, at most two for a line, best first. */
export function mutantsFor(file: string, text: string, lines: ReadonlySet<number>): Mutant[] {
  const family = familyOf(file);
  if (!family) return [];
  const source = text.split("\n");
  const mask = maskSource(text, family).split("\n");
  // Rust keeps its unit tests at the end of the source file.
  const testsFrom = family === "rust" ? source.findIndex((line) => /#\[cfg\(test\)\]/.test(line)) : -1;
  const mutants: Mutant[] = [];
  for (const number of [...lines].sort((a, b) => a - b)) {
    const raw = source[number - 1];
    const masked = mask[number - 1];
    if (raw === undefined || masked === undefined || !masked.trim()) continue;
    if (testsFrom >= 0 && number > testsFrom) continue;
    if (DECLARES.test(raw) || TALK.test(masked) || /\bTYPE_CHECKING\b|\b__name__\b|\bimport\.meta\.main\b/.test(raw))
      continue;
    const end = raw.endsWith("\r") ? "\r" : "";
    const line = end ? raw.slice(0, -1) : raw;
    const next = mask.slice(number).find((l) => l.trim()) ?? "";
    let found = 0;
    for (const rule of RULES) {
      const after = rule.apply(line, end ? masked.slice(0, -1) : masked, family, next);
      if (after === undefined || after === line) continue;
      mutants.push({ file, line: number, kind: rule.kind, before: line, after });
      if (++found === 2) break;
    }
  }
  return mutants;
}

/**
 * The mutants to run, in an order where any beginning is spread over the files and over each file: first one per
 * line, then the second ones. Running out of time then still says something about the whole change.
 */
export function pickMutants(all: Mutant[], limit: number): Mutant[] {
  const seen = new Set<string>();
  const first: Mutant[] = [];
  const second: Mutant[] = [];
  for (const mutant of all) {
    const key = mutant.file + ":" + mutant.line;
    (seen.has(key) ? second : first).push(mutant);
    seen.add(key);
  }
  const take = (list: Mutant[], count: number): Mutant[] => {
    const groups = new Map<string, Mutant[]>();
    for (const mutant of list) groups.set(mutant.file, [...(groups.get(mutant.file) ?? []), mutant]);
    const files = [...groups.values()].map((group) =>
      group.map((mutant, i) => ({ mutant, rank: spread(i, group.length) })).sort((a, b) => a.rank - b.rank)
    );
    const picked: Mutant[] = [];
    for (let i = 0; picked.length < Math.min(count, list.length); i++)
      for (const group of files) if (group[i] && picked.length < count) picked.push(group[i]!.mutant);
    return picked;
  };
  const one = take(first, limit);
  return [...one, ...take(second, limit - one.length)];
}

/** Order of `index` when a range is visited by halving it. */
function spread(index: number, length: number): number {
  let low = 0;
  let high = length - 1;
  let rank = 1;
  for (;;) {
    const middle = (low + high) >> 1;
    if (index === middle) return rank;
    rank *= 2;
    if (index < middle) high = middle - 1;
    else {
      low = middle + 1;
      rank++;
    }
  }
}
