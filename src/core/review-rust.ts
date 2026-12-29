import { statement } from "./review-dataflow.js";
import { blankQuotedStrings } from "./review-rules.js";

export const rustRules = [
  {
    id: "ANVIL-R007",
    severity: "high",
    baseConfidence: "medium",
    title: "Built SQL passed to a database",
    recommendation: "Use sqlx::query with placeholders and .bind(value).",
  },
  {
    id: "ANVIL-R008",
    severity: "high",
    baseConfidence: "medium",
    title: "Built command passed to a shell",
    recommendation: "Use Command::new with a fixed program and pass values with .arg(value).",
  },
  {
    id: "ANVIL-R011",
    severity: "high",
    baseConfidence: "high",
    title: "TLS certificate checks disabled",
    recommendation: "Remove danger_accept_invalid_certs(true) and configure a trusted certificate.",
  },
] as const;

const sql =
  /(?:\b(?:sqlx|diesel|rusqlite)::|\.|\b)(?:query(?:_as|_scalar|_one|_opt|_row|_map|_raw)?|execute(?:_batch)?|prepare(?:_cached)?|sql_query)(?:::\s*<[^();]+>)?\s*\(/g;
const shell =
  /\bCommand::new\(\s*"(?:[^"]*[/\\])?(?:(?:ba)?sh"\s*\)\s*\.arg\(\s*"-c"|cmd(?:\.exe)?"\s*\)\s*\.arg\(\s*"\/C"|powershell(?:\.exe)?"\s*\)\s*\.arg\(\s*"-Command")\s*\)\s*\.arg\(/gi;
const tls = /\.danger_accept_invalid_certs\s*\(\s*true\s*\)/;
const sqlText = /\b(?:select|update|insert|delete|alter|create|drop|with|where|from|truncate|replace)\b/i;
const literal = /^&?\s*"(?:[^"\\]|\\.)*"\s*$/;

// Drop comments and inline test items without shifting physical line numbers.
function production(source: string) {
  const cleaned = source.replace(
    /r(#+)"[\s\S]*?"\1|"(?:[^"\\]|\\.)*"|'(?:\\.|[^'\\])'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (token) =>
      token.startsWith("/")
        ? token.replace(/[^\n]/g, " ")
        : token.startsWith("r")
          ? token
              .replace(/^r#+|#+$/g, "")
              .replace(/\\"/g, '"')
              .replace(/(?<!^)"(?!$)/g, '\\"')
          : token
  );
  let skipping = false,
    depth = 0;
  return cleaned.split(/\r?\n/).map((line) => {
    const mask = blankQuotedStrings(line);
    let start = 0,
      kept = "";
    for (const match of mask.matchAll(/#\s*\[\s*(?:cfg\s*\(\s*test\s*\)|test)\s*\]|[{};]/g)) {
      const pos = match.index!;
      if (!skipping && match[0].startsWith("#")) {
        kept += line.slice(start, pos);
        skipping = true;
      } else if (skipping) {
        if (match[0] === "{") depth++;
        if ((match[0] === "}" && --depth === 0) || (match[0] === ";" && !depth)) {
          skipping = false;
          start = pos + 1;
        }
      }
    }
    return kept + (skipping ? "" : line.slice(start));
  });
}

function argument(text: string) {
  let depth = 0;
  const mask = blankQuotedStrings(text);
  for (let i = 0; i < mask.length; i++) {
    if (!depth && /[,)]/.test(mask[i]!)) return text.slice(0, i).trim();
    if ("([".includes(mask[i]!)) depth++;
    if (")]".includes(mask[i]!)) depth--;
  }
  return text.trim();
}

export function rustFindings(source: string) {
  const lines = production(source);
  const matches = new Map<number, Set<string>>();
  const built = new Map<string, number>();
  const statements = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) continue;
    if (/\bfn\s+\w+/.test(blankQuotedStrings(line)) || /^\s*}/.test(line)) {
      built.clear();
      statements.clear();
    }
    const joined = /[{}]\s*$/.test(line) ? { text: line, end: i + 1 } : statement(lines, i, ".rs", /$^/);
    const report = (id: string) => {
      const ids = matches.get(i) ?? new Set<string>();
      ids.add(id);
      matches.set(i, ids);
    };
    for (const piece of joined.text.match(/(?:"(?:[^"\\]|\\.)*"|[^";])+/g) ?? []) {
      const mask = blankQuotedStrings(piece);
      const dynamic = (arg: string) => {
        const name = /^&?\s*(\w+)(?:\.as_str\(\))?$/.exec(arg)?.[1];
        if (name && i - (built.get(name) ?? -Infinity) <= 40) return true;
        return (
          (/\+\s*&?\s*[a-z_]/i.test(blankQuotedStrings(arg).trimEnd()) && !/\+\s*&?\s*"/.test(arg)) ||
          (/\bformat!\s*\(/.test(blankQuotedStrings(arg)) &&
            /format!\s*\(\s*"(?:[^"\\]|\\.)*?(?<!\{)\{(?!\{)/.test(arg))
        );
      };
      const assign = /\blet\s+(?:mut\s+)?(\w+)(?:\s*:[^=]+)?\s*=|^\s*(\w+)\s*=(?!=)/.exec(mask);
      if (assign) {
        const name = (assign[1] ?? assign[2])!;
        const rhs = piece.slice(assign.index + assign[0].length).trim();
        if (sqlText.test(rhs)) statements.add(name);
        else statements.delete(name);
        if (dynamic(rhs)) built.set(name, i);
        else built.delete(name);
      }
      for (const m of mask.matchAll(/\b(\w+)\.push_str\s*\(/g)) {
        const appended = argument(piece.slice(m.index! + m[0].length));
        if (sqlText.test(appended)) statements.add(m[1]!);
        if (!literal.test(appended)) built.set(m[1]!, i);
      }
      for (const [pattern, id] of [
        [sql, "ANVIL-R007"],
        [shell, "ANVIL-R008"],
      ] as const) {
        for (const m of piece.matchAll(pattern)) {
          if (!mask[m.index!]?.trim()) continue;
          const arg = argument(piece.slice(m.index! + m[0].length));
          if (!dynamic(arg)) continue;
          // Generic methods such as jobs.execute also accept formatted strings.
          if (
            pattern === sql &&
            !/^(?:sqlx|rusqlite|diesel)::/.test(m[0]) &&
            !sqlText.test(arg) &&
            !statements.has(/^&?\s*(\w+)/.exec(arg)?.[1] ?? "")
          )
            continue;
          report(id);
        }
      }
      if (tls.test(mask)) report("ANVIL-R011");
    }
    i = joined.end - 1;
  }
  return matches;
}
