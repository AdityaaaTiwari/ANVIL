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
const literal = /^&?\s*"((?:[^"\\]|\\.)*)"\s*$/;
/**
 * Where a value goes in SQL: after a comparison, or inside quotes. A table, a column or a list of placeholders cannot
 * be bound, so nearly every project builds those as text, and reporting them would hide the real ones.
 */
const takesValue = (before: string) =>
  (before.match(/'/g) ?? []).length % 2 === 1 || /(?:[=<>]|\bi?like)\s*$/i.test(before);
/** A name in capitals is a constant, and a quoting function has done its work. */
const settled = (arg: string | undefined) =>
  arg !== undefined && (/^&?(?:\w+::)*[A-Z][A-Z0-9_]*$/.test(arg) || /\b(?:quote|escape)\w*\s*\(/.test(arg));

// Drop comments and inline test items without shifting physical line settledNames.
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

/** Whether text puts a value into SQL, by `format!` or by `+`. */
function putsValue(text: string, settledNames: ReadonlySet<string>): boolean {
  const fixed = (arg: string | undefined) =>
    settled(arg) || (arg !== undefined && settledNames.has(arg.replace(/^&\s*/, "")));
  // sqlx asks the author to state that a built query was looked at.
  if (/\bAssertSqlSafe\s*\(/.test(text)) return false;
  for (const found of blankQuotedStrings(text).matchAll(/\bformat!\s*\(/g)) {
    const inner = text.slice(found.index + found[0].length);
    const template = /^\s*"((?:[^"\\]|\\.)*)"/.exec(inner);
    if (!template) continue;
    const args: string[] = [];
    let rest = inner.slice(template[0].length).replace(/^\s*,/, "");
    while (rest.trim() && args.length < 20) {
      const arg = argument(rest);
      args.push(arg);
      const after = rest.slice(rest.indexOf(arg) + arg.length).trimStart();
      if (!after.startsWith(",")) break;
      rest = after.slice(1);
    }
    let next = 0;
    for (const hole of template[1]!.matchAll(/\{\{|\}\}|\{([\w.]*)(?::[^}]*)?\}/g)) {
      if (hole[1] === undefined) continue;
      const name = hole[1];
      const arg =
        name === ""
          ? args[next++]
          : /^\d+$/.test(name)
            ? args[Number(name)]
            : (args.find((a) => new RegExp("^" + name + "\\s*=").test(a)) ?? name);
      if (takesValue(template[1]!.slice(0, hole.index)) && !fixed(arg?.replace(/^\w+\s*=\s*/, ""))) return true;
    }
  }
  for (const join of text.matchAll(
    /"((?:[^"\\]|\\.)*)"(?:\.(?:to_owned|to_string|into)\(\))?\s*\+\s*(&?\s*[a-z_][\w.]*)/gi
  ))
    if (takesValue(join[1]!) && !fixed(join[2])) return true;
  return false;
}

export function rustFindings(source: string) {
  const lines = production(source);
  const matches = new Map<number, Set<string>>();
  const built = new Map<string, number>();
  /** Strings with a value in their SQL, and the last text of a string that is put together step by step. */
  const valued = new Map<string, number>();
  const tails = new Map<string, string>();
  const settledNames = new Set<string>();
  const statements = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) continue;
    if (/\bfn\s+\w+/.test(blankQuotedStrings(line)) || /^\s*}/.test(line)) {
      built.clear();
      valued.clear();
      tails.clear();
      settledNames.clear();
      statements.clear();
    }
    const joined = /[{}]\s*$/.test(line) ? { text: line, end: i + 1 } : statement(lines, i, ".rs", /$^/);
    // A number, or a name from a list written in the code, cannot change what a statement means.
    const listed = /\bfor\s+(\w+)\s+in\s+&?\[\s*"[^\]]*"\s*,?\s*\]/.exec(joined.text);
    if (listed) settledNames.add(listed[1]!);
    for (const typed of blankQuotedStrings(joined.text).matchAll(
      /\b(\w+)\s*:\s*&?(?:[iu](?:8|16|32|64|128|size)|f32|f64|bool)\b|\blet\s+(\w+)\s*=[^;]*(?:\.(?:as_millis|as_secs|as_micros|as_nanos|len|count)\(\)|\bas\s+[iuf]\d+)\s*;/g
    ))
      settledNames.add((typed[1] ?? typed[2])!);
    // A statement may start far above the call, for example at the function that contains it.
    const report = (id: string, call?: string) => {
      const name = call && /([\w:]+?)(?:::\s*<[^()]*>)?\s*\(/.exec(call)?.[1];
      let row = i;
      if (name)
        for (let at = i; at < joined.end; at++)
          if (new RegExp("(?<!fn\\s+)\\b" + name + "\\s*(?:::\\s*<|\\()").test(lines[at]!)) {
            row = at;
            break;
          }
      const ids = matches.get(row) ?? new Set<string>();
      ids.add(id);
      matches.set(row, ids);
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
        if (putsValue(rhs, settledNames)) valued.set(name, i);
        else valued.delete(name);
        const start = /"((?:[^"\\]|\\.)*)"\s*(?:\)|\.\w+\(\))?\s*$/.exec(rhs)?.[1];
        if (start === undefined) tails.delete(name);
        else tails.set(name, start);
      }
      for (const m of mask.matchAll(/\b(\w+)\.push_str\s*\(/g)) {
        const appended = argument(piece.slice(m.index! + m[0].length));
        if (sqlText.test(appended)) statements.add(m[1]!);
        const text = literal.exec(appended)?.[1];
        if (text === undefined) {
          built.set(m[1]!, i);
          if (putsValue(appended, settledNames) || (takesValue(tails.get(m[1]!) ?? "") && !settled(appended)))
            valued.set(m[1]!, i);
          tails.delete(m[1]!);
        } else tails.set(m[1]!, (tails.get(m[1]!) ?? "") + text);
      }
      for (const [pattern, id] of [
        [sql, "ANVIL-R007"],
        [shell, "ANVIL-R008"],
      ] as const) {
        for (const m of piece.matchAll(pattern)) {
          if (!mask[m.index!]?.trim()) continue;
          const arg = argument(piece.slice(m.index! + m[0].length));
          if (pattern === sql) {
            const name = /^&?\s*(\w+)(?:\.as_str\(\))?$/.exec(arg)?.[1];
            if (!(name && i - (valued.get(name) ?? -Infinity) <= 40) && !putsValue(arg, settledNames)) continue;
          } else if (!dynamic(arg)) continue;
          // Generic methods such as jobs.execute also accept formatted strings.
          if (
            pattern === sql &&
            !/^(?:sqlx|rusqlite|diesel)::/.test(m[0]) &&
            !sqlText.test(arg) &&
            !statements.has(/^&?\s*(\w+)/.exec(arg)?.[1] ?? "")
          )
            continue;
          report(id, m[0]);
        }
      }
      if (tls.test(mask)) report("ANVIL-R011");
    }
    i = joined.end - 1;
  }
  return matches;
}
