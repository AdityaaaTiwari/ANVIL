import type { IntegrityIssue } from "./types.js";
import type { Versions } from "./versions.js";
import { TEST_FILE } from "./patterns.js";

interface Row {
  key: string;
  line: number;
}
const compact = (s: string) =>
  s
    .replace(/\s+/g, "")
    .replace(/'/g, '"')
    .replace(/,(?=[\]})])/g, "");
/** The index of the brace that closes the one at `open`. */
function closing(text: string, open: number) {
  let depth = 0;
  for (let i = open; i >= 0 && i < Math.min(text.length, open + 20_000); i++) {
    if (text[i] === "{") depth++;
    if (text[i] === "}" && --depth === 0) return i;
  }
  return open;
}
function parse(file: string, text: string) {
  const tables = new Map<string, Row[]>(),
    numbers = new Map<string, { value: number; line: number; kind: string }>();
  const lines = text.split(/\r?\n/);
  let name = "",
    offset = 0;
  const add = (title: string, row: Row) => {
    if (!tables.has(title)) tables.set(title, []);
    tables.get(title)!.push(row);
  };
  const record = (key: string, kind: string, value: number, line: number) => {
    numbers.set(key, { kind, value, line });
  };
  for (const [i, line] of lines.entries()) {
    const pos = offset;
    offset += line.length + 1;
    if (/^\s*(?:\/\/|#(?!\[)|\*)/.test(line)) continue;
    const nextName = () => /(?:def|fn|void)\s+(\w+)/.exec(text.slice(pos, pos + 4096))?.[1] ?? "";
    const decl = /(?:def|func|void|fn)\s+(\w+)|\b(?:it|test|describe)\s*\(?\s*["']([^"']+)/.exec(line);
    if (decl) name = decl[1] ?? decl[2]!;
    const rust = /#\[case\((.*)\)\]/.exec(line);
    if (rust) add(nextName(), { key: compact(rust[1]!), line: i + 1 });
    const table =
      /\b(?:test|it)\.each\s*\(|@(?:pytest\.mark\.parametrize|CsvSource|ValueSource)\s*\(|\[\]struct\b|(?:where|with_them|parameterized)\s*[\s(]|(?:cases|table|tests)\s*:=\s*\[\]\w+/.exec(
        line
      );
    if (table) {
      let open = pos + table.index + table[0].length;
      const go = table[0].includes("[]");
      if (go && table[0].includes("struct")) open = closing(text, text.indexOf("{", open)) + 1;
      if (table[0].includes("parametrize")) open = text.indexOf(",", open) + 1;
      const annotation = table[0].includes("Source");
      const start = annotation ? open - 1 : text.indexOf(go ? "{" : "[", open);
      if (start < 0 || start - open > 1000) continue;
      let depth = 0,
        quote = "",
        rowStart = start + 1,
        rowLine = i + 1,
        ln = i + 1,
        end = start;
      const rows: Row[] = [];
      for (let j = start + 1; j < text.length; j++) {
        const ch = text[j]!;
        if (ch === "\n") ln++;
        if (quote) {
          if (ch === "\\") j++;
          else if (ch === quote) quote = "";
          continue;
        }
        // An apostrophe in a comment is not a string.
        if ((text.startsWith("//", j) && !/\.(?:py|rb)$/.test(file)) || (ch === "#" && /\.(?:py|rb)$/.test(file))) {
          j = (text.indexOf("\n", j) + 1 || text.length + 1) - 2;
          continue;
        }
        if (ch === "'" || ch === '"' || ch === "`") {
          quote = ch;
          continue;
        }
        if ("([{".includes(ch)) {
          if (annotation && ch === "{" && depth === 0) {
            rowStart = j + 1;
            continue;
          }
          depth++;
        }
        if (depth === 0 && ",]})".includes(ch)) {
          const raw = text.slice(rowStart, j);
          const key = compact(raw);
          if (key) rows.push({ key, line: rowLine + (raw.match(/^\s*/)?.[0].split("\n").length ?? 1) - 1 });
          rowStart = j + 1;
          rowLine = ln;
          if (ch !== ",") {
            end = j;
            break;
          }
        } else if (")]}".includes(ch)) depth--;
      }
      const title = table[0].includes(".each")
        ? /^\s*\)\s*\(\s*["']([^"']+)/.exec(text.slice(end + 1, end + 512))?.[1]
        : go || table[0].includes("where")
          ? name
          : nextName();
      if (title) for (const row of rows) add(title, row);
    }
    const scope = /^\s*[@#]/.test(line) ? nextName() : name;
    for (const m of line.matchAll(/\b(max_examples|numRuns|cases|-?fuzztime)\s*[:=]\s*(\d[\d_]*)(ms|s|m|h)?/g)) {
      const unit: Record<string, number> = { ms: 0.001, s: 1, m: 60, h: 3600 };
      record(scope + ":" + m[1], "runs", Number(m[2]!.replaceAll("_", "")) * (unit[m[3] ?? ""] ?? 1), i + 1);
    }
    if (/\bintegers\s*\(/.test(line))
      record(scope + ":integers", "range", /\bintegers\s*\(\s*\)/.test(line) ? 0 : 1, i + 1);
    const timeout = /\b(?:it|test)\s*\(\s*["']([^"']+)["'].*,\s*(\d+)\s*\)\s*;?\s*$/.exec(line);
    if (timeout && line.split(",").length >= 3) record(timeout[1] + ":timeout", "timeout", Number(timeout[2]), i + 1);
    if (/\b(?:abs|Abs|approx|isclose|allclose|assertAlmostEqual)\s*\(/.test(line)) {
      for (const m of line.matchAll(
        /(?:\b(rel|abs|abs_tol|rel_tol|rtol|atol|places|delta)\s*=|([<>]=?))\s*([\d.]+(?:[eE][+-]?\d+)?)/g
      )) {
        record(
          scope + ":" + (m[1] ?? m[2]),
          "tolerance",
          m[1] === "places" ? 10 ** -Number(m[3]) : Number(m[3]),
          i + 1
        );
      }
    }
  }
  return { tables, numbers };
}
export function narrowedIssues(
  files: Versions[],
  sources: string[] = [],
  gone: string[] = [],
  shared: string[] = [],
  removed: string[] = []
) {
  const issues: IntegrityIssue[] = [];
  // Names and values that left the source: rows that tested them have nothing left to test.
  const tokens = (text: string) => text.match(/\b[A-Za-z]\w{3,}\b/g)?.map((w) => w.toLowerCase()) ?? [];
  const kept = new Set(shared.flatMap(tokens));
  const retired = new Set(removed.flatMap(tokens).filter((w) => !kept.has(w)));
  const remaining = [...files.map((f) => compact(f.after)), ...shared.map(compact)];
  for (const { file, before, after } of files) {
    if (!before || !after || (!TEST_FILE.test(file) && !file.endsWith(".rs") && !before.includes("fuzztime"))) continue;
    const old = parse(file, before),
      now = parse(file, after);
    for (const [name, rows] of old.tables) {
      const current = now.tables.get(name);
      if (!current || current.length >= rows.length) continue;
      const keys = new Set(current.map((r) => r.key));
      const lost = rows.filter(
        (r) =>
          !keys.has(r.key) &&
          !remaining.some((s) => s.includes(r.key)) &&
          !gone.some((n) => r.key.toLowerCase().includes(n.toLowerCase()))
      );
      if (!lost.length) continue;
      // Rows that only changed text are edits; the table shrank by the difference in size.
      const had = new Set(rows.map((r) => r.key));
      const grown = current.some((r) => !had.has(r.key));
      const dropped = Math.min(lost.length, rows.length - current.length);
      const related = sources.some((s) => {
        const stem = s.split("/").at(-1)!.split(".")[0]!.toLowerCase();
        return (
          stem.length > 0 &&
          (file.toLowerCase().includes(stem) || name.toLowerCase().includes(stem) || before.includes(stem))
        );
      });
      const left = new Set(current.flatMap((r) => tokens(r.key)));
      const obsolete = lost.every((r) => tokens(r.key).some((w) => retired.has(w) && !left.has(w)));
      issues.push({
        file,
        line: lost[0]!.line,
        kind: "narrowed-test",
        // Dropping rows next to a source change, with none added, is how a failing case disappears.
        severity: !obsolete && (dropped * 2 >= rows.length || (related && !grown)) ? "high" : "medium",
        detail:
          name +
          " rows: " +
          rows.length +
          " → " +
          (rows.length - dropped) +
          (related ? " while its source changed" : ""),
      });
    }
    for (const [key, { kind, value, line }] of now.numbers) {
      const prev = old.numbers.get(key)?.value;
      if (prev === undefined || prev === value) continue;
      const weakened =
        kind === "range"
          ? value > prev
          : kind === "runs"
            ? prev >= 10 * value
            : value >= 10 * prev * (1 - Number.EPSILON);
      if (weakened)
        issues.push({
          file,
          line,
          kind: kind === "tolerance" ? "weakened-test" : "narrowed-test",
          severity: kind === "tolerance" ? "high" : "medium",
          detail: key + " " + kind + ": " + prev + " → " + value,
        });
    }
  }
  return issues;
}
