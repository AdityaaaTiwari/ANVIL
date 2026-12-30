import { blankQuotedStrings, isCommentLine, SQL, SQL_PAIR, SQL_METHODS, SHELL_CALLS } from "./review-rules.js";

interface Builder {
  variable: string;
  line: number;
  kind: "sql" | "shell";
  language: string;
}

const sqlText = new RegExp(SQL_PAIR + "|" + SQL, "i");
const assignment =
  /^\s*(?:(?:const|let|var|val|String|string|final\s+String|auto)\s+)?(\$?[a-zA-Z_]\w*)\s*(?::\s*string\s*)?(:?=)(?!=|>)\s*(.+)$/;
export const boundary =
  /^\s*(?:(?:export|default|async|public|protected|private|internal|static|final|override|suspend)\s+)*(?:(?:def|func|function|fun|class)\s+|(?:\w+(?:<[^>]+>)?\s+)?(?!if\b|for\b|while\b|switch\b|catch\b)\w+\s*\([^;]*\)\s*\{|(?:const|let|var)\s+\w+\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>))/;
const literal =
  /^(?:(fmt\.Sprintf|String\.format|sprintf)\s*\(\s*)?(f|\$@?|@\$)?("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\x60(?:[^\x60\\]|\\.)*\x60)(.*)$/i;
const dynamic = (value: string) => /[a-zA-Z_]/.test(value.replace(/\b[A-Z_][A-Z_0-9]*\b/g, ""));

function classify(rhs: string, ext: string): Builder["kind"] | "constant" | undefined {
  rhs = rhs.replace(/^\(+\s*/, "");
  const parts = literal.exec(rhs);
  if (!parts) return;
  const [, format, prefix, quoted, tail] = parts;
  const text = quoted!.slice(1, -1);
  const rest = tail!.trimStart();
  let interpolations: RegExp | undefined;
  if (prefix && /[f$]/i.test(prefix)) interpolations = /(?<!\{)\{([^{}]+)\}/g;
  else if (ext === ".rb" && quoted!.startsWith('"')) interpolations = /#\{([^{}]+)\}/g;
  else if ([".kt", ".kts", ".php"].includes(ext) && quoted!.startsWith('"')) interpolations = /\$\{?(\w+)/g;
  else if (quoted!.startsWith("\x60") && ext !== ".go") interpolations = /\$\{([^{}]+)\}/g;
  const built = interpolations && Array.from(text.matchAll(interpolations)).some((m) => dynamic(m[1]!.split(":")[0]!));
  if (!built) {
    const args = format
      ? rest.match(/^,\s*(.*)\)/)?.[1]
      : rest.match(/^(?:\+|%|\.format\s*\(|\.(?=\s*\$))\s*(.+)/)?.[1];
    if (!args && !interpolations) return;
    if (!args || !dynamic(blankQuotedStrings(args).split(/;|\/\/|#/)[0]!)) return "constant";
  }
  if (sqlText.test(text)) return "sql";
  if (/^\s*(?:(?:-c|\/c|-command)\s+)?(?:[\w.-]+[\\/])*[a-z_][\w.-]*(?:\s|$)|^\s*\/[\w./-]+\s/i.test(text))
    return "shell";
}

interface Sinks {
  sql: RegExp;
  shell: RegExp;
}
const js: Sinks = {
  sql: new RegExp(String.raw`\.(?:${SQL_METHODS.js})\s*\(`),
  shell:
    /(?<![.\w$])(?:exec|execSync)\s*\(|\b(?:cp|child_process|childProcess|childprocess|shell|shelljs)\.exec(?:Sync)?\s*\(/,
};
const jvm: Sinks = {
  sql: new RegExp(String.raw`\b(?:${SQL_METHODS.jvm})\s*\(`),
  shell: new RegExp(SHELL_CALLS.jvm),
};
const sinks: Record<string, Sinks> = {
  ".py": {
    sql: new RegExp(String.raw`\.(?:${SQL_METHODS.python}|query)\s*\(`),
    shell: new RegExp(
      String.raw`\bos\.(?:system|popen)\s*\(|\bsubprocess\.(?:getoutput|getstatusoutput|(?:${SHELL_CALLS.python})(?=\s*\([^)]*\bshell\s*=\s*True\b))\s*\(`
    ),
  },
  ".go": {
    sql: /\.(?:(?:QueryRow|Query|Exec)Context\s*\(\s*\w+\s*,|(?:QueryRow|Query|Exec|Raw)\s*\()/,
    shell: new RegExp(SHELL_CALLS.go),
  },
  ".java": jvm,
  ".kt": jvm,
  ".kts": jvm,
  ".cs": {
    sql: /\b(?:\w*(?:Sql|Npgsql|MySql|Sqlite|OleDb|Odbc)Command|FromSqlRaw|ExecuteSqlRaw(?:Async)?|Query(?:Async)?|Execute(?:Async)?)\s*(?:<[^>]*>)?\s*\(/,
    shell: new RegExp(SHELL_CALLS.cs, "i"),
  },
  ".rb": {
    sql: new RegExp(String.raw`\.(?:${SQL_METHODS.ruby})\s*\(?`),
    shell: new RegExp(String.raw`\b(?:system|exec|spawn|IO\.popen|${SHELL_CALLS.ruby})\b\s*\(?|\x60#\{`),
  },
  ".php": {
    sql: new RegExp(String.raw`\bmysqli?_query\s*\(\s*\$\w+\s*,|->(?:${SQL_METHODS.php})\s*\(`),
    shell: new RegExp(String.raw`\b(?:${SHELL_CALLS.php})\s*\(`),
  },
};

export function sinksFor(extension: string) {
  return sinks[extension] ?? js;
}

function call(pattern: RegExp, ext: string) {
  const end = ext === ".rb" ? String.raw`\s*(?:[,);]|\}\x60|$)` : String.raw`\s*[,)]`;
  return new RegExp("(?:" + pattern.source + ")\\s*(\\$?[a-zA-Z_]\\w*)(?=" + end + ")", pattern.flags + "g");
}

// Limit lookahead to a single short statement. Ignore punctuation in literals and
// comments, and never consume an enclosing function body as part of the call.
export function statement(lines: readonly string[], start: number, language: string, sqlCall: RegExp) {
  let sinkLine: number | undefined;
  let text = "";
  let depth = 0;
  const python = language === ".py";
  for (let index = start; index < lines.length && index < start + 15; index++) {
    const raw = lines[index]!.trim();
    const mask = blankQuotedStrings(raw).replace(/\x60[^\x60]*\x60/g, (s) => " ".repeat(s.length));
    const comment = mask.search(python || language === ".rb" ? /#/ : language === ".php" ? /\/\/|#|\/\*/ : /\/\/|\/\*/);
    const code = comment < 0 ? mask : mask.slice(0, comment);
    if (sinkLine === undefined && sqlCall.test(code)) sinkLine = index + 1;
    const part = raw.slice(0, code.length).trimEnd();
    text += (text ? " " : "") + (python ? part.replace(/\\$/, "") : part);
    for (const char of code) {
      if (char === "(" || char === "[" || char === "{") depth++;
      if (char === ")" || char === "]" || char === "}") depth--;
    }
    // `try (X x = new X(…)) {` is complete: the open brace starts its body.
    if (
      index > start &&
      depth === 1 &&
      code.trimEnd().endsWith("{") &&
      /^\}?\s*(?:try|if|while|using|switch)\s*\(/.test(text)
    )
      return { text, end: index + 1, sinkLine };
    const next = lines[index + 1] ?? "";
    const more = python
      ? part.endsWith("\\")
      : /(?:[+=.%&|?:,-]|\\)$/.test(part) || /^\s*(?:[+.&|%?]|-(?!>))/.test(next);
    if (part.endsWith(";") || (depth <= 0 && !more) || index + 1 >= lines.length)
      return { text, end: index + 1, sinkLine };
  }
  return { text: lines[start]!, end: start + 1 };
}

interface TrackedStatement {
  flow?: Builder;
  joined?: string;
  end: number;
  constant: boolean;
  sqlBuilder?: boolean;
}

/** One tracker per file. A new declaration replaces the binding, even for unknown RHS values.
 * A function signature or a closing brace ends the current approximation of scope. */
export function trackDataflow(language: string, lines: readonly string[]) {
  const patterns = sinksFor(language);
  const sql = call(patterns.sql, language);
  const shell = call(patterns.shell, language);
  const variables = new Map<string, Builder>();
  const expiry: Builder[] = [];
  const templates = patterns === js || language === ".go";
  let block = false;
  let inTemplate = false;
  let through = 0;
  let pending: { line: number; statement: TrackedStatement } | undefined;
  return (source: string, line: number): TrackedStatement | undefined => {
    // Deliver joined SQL at the call so normal suppression and diff handling use its physical line.
    if (pending?.line === line) {
      const result = pending.statement;
      pending = undefined;
      return result;
    }
    if (line <= through) return;
    while (expiry.length && line - expiry[0]!.line > 40) {
      const old = expiry.shift()!;
      if (variables.get(old.variable) === old) variables.delete(old.variable);
    }
    if (inTemplate) {
      if (/(?<!\\)\x60/.test(source)) inTemplate = false;
      return;
    }
    if (block) {
      if (source.includes("*/")) block = false;
      return;
    }
    if (source.trimStart().startsWith("/*") && !source.includes("*/")) {
      block = true;
      return;
    }
    if (!source.trim() || isCommentLine(language, source)) return;
    if (templates && source.includes("\x60")) {
      const ticks = blankQuotedStrings(source)
        .split("//")[0]!
        .match(/(?<!\\)\x60/g);
      if (ticks && ticks.length % 2) {
        inTemplate = true;
        return;
      }
    }
    if (variables.size && (boundary.test(source) || /^\s*}/.test(source))) variables.clear();
    // Avoid joining unrelated code (particularly blocks and long declarations).
    // A literal by itself can be a continuation, never the start of a new assignment or call.
    if (/^\s*["']/.test(source)) return;
    if (!source.includes("=") && !source.includes("(") && language !== ".rb") return;
    if (/[{;]\s*$/.test(source) && !source.includes("=") && !variables.size) return;
    const joined =
      /(?:[=(,+.%\\]|["'\x60])\s*$/.test(source) || /\([^)]*$/.test(source) || /^\s*[+.]/.test(lines[line] ?? "")
        ? statement(lines, line - 1, language, patterns.sql)
        : { text: source, end: line };
    through = joined.end;
    source = joined.text;
    const assign = source.includes("=") ? assignment.exec(source) : null;
    const result: TrackedStatement = { end: through, constant: false };
    if (through > line) result.joined = source;
    let found: Builder | undefined;
    if (variables.size && (source.includes("(") || language === ".rb")) {
      for (const pattern of [sql, shell]) {
        for (const match of source.matchAll(pattern)) {
          const item = variables.get(match[1]!);
          if (!item || line - item.line > 40 || item.kind !== (pattern === sql ? "sql" : "shell")) continue;
          const code = templates ? source.replace(/\x60(?:[^\x60\\]|\\.)*\x60/g, (s) => " ".repeat(s.length)) : source;
          const before = blankQuotedStrings(code).slice(0, match.index + 1);
          if (/\/\/|\/\*/.test(before) || ([".py", ".rb", ".php"].includes(language) && before.includes("#"))) continue;
          if (!before.at(-1)?.trim()) continue;
          found = item;
          break;
        }
        if (found) break;
      }
    }
    if (assign) {
      const name = assign[1]!;
      variables.delete(name);
      const kind = classify(assign[3]!, language);
      if (kind === "constant") result.constant = true;
      else if (kind) {
        if (kind === "sql") result.sqlBuilder = true;
        const builder = { variable: name, line, kind, language };
        variables.set(name, builder);
        expiry.push(builder);
      }
    }
    if (found) result.flow = found;
    if (joined.sinkLine && joined.sinkLine > line) {
      pending = { line: joined.sinkLine, statement: result };
      return;
    }
    return result;
  };
}
