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
function parse(text: string) {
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
      if (go && table[0].includes("struct")) open = text.indexOf("}", open) + 1;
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
        if (ch === "'" || ch === '"') {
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
export function narrowedIssues(files: Versions[], sources: string[] = [], gone: string[] = [], shared: string[] = []) {
  const issues: IntegrityIssue[] = [];
  const remaining = [...files.map((f) => compact(f.after)), ...shared.map(compact)];
  for (const { file, before, after } of files) {
    if (!before || !after || (!TEST_FILE.test(file) && !file.endsWith(".rs") && !before.includes("fuzztime"))) continue;
    const old = parse(before),
      now = parse(after);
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
      const related = sources.some((s) => {
        const stem = s.split("/").at(-1)!.split(".")[0]!.toLowerCase();
        return (
          stem.length > 0 &&
          (file.toLowerCase().includes(stem) || name.toLowerCase().includes(stem) || before.includes(stem))
        );
      });
      issues.push({
        file,
        line: lost[0]!.line,
        kind: "narrowed-test",
        severity: related || lost.length * 2 >= rows.length ? "high" : "medium",
        detail: name + " rows: " + rows.length + " → " + (rows.length - lost.length),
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
