/**
 * Injection-shaped patterns for the languages beyond JavaScript/TypeScript that ANVIL's integrity checks
 * already cover (Python, Go, Java, Kotlin, C#, Ruby, PHP), plus SQL and TLS rules for JS/TS.
 *
 * Every rule here matches the *unsafe shape* only: a SQL statement or a shell command built by string
 * concatenation, interpolation or formatting, evaluation of a non-literal string, a known-unsafe
 * deserializer, or TLS verification switched off. The safe form (parameters, argument arrays,
 * literals) does not match, so a finding is worth reading. Test files are skipped: these rules are
 * about code that ships.
 */
import type { ReviewSeverity, RuleConfidence } from "./code-review.js";

export interface LanguageRule {
  id: string;
  severity: ReviewSeverity;
  confidence: RuleConfidence;
  title: string;
  /** File extensions (lowercase, with dot) the rule applies to. */
  extensions: readonly string[];
  pattern: RegExp;
  recommendation: string;
  /** Match against the line with its quoted string literals blanked out. */
  outsideStrings?: boolean;
}

const PY = [".py"];
const RS = [".rs"];
const GO = [".go"];
const JVM = [".java", ".kt", ".kts"];
const CS = [".cs"];
const RB = [".rb"];
const PHP = [".php"];
const JS = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"];

/** A SQL keyword that starts or clearly belongs to a statement. */
export const SQL = String.raw`(?:SELECT\s[^"'\x60]*\bFROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|\bWHERE\b|\bORDER\s+BY\b)`;

/** Shared method names for literal and plain-variable SQL arguments. */
export const SQL_METHODS = {
  js: String.raw`query|execute|raw|unsafe|\$queryRawUnsafe|\$executeRawUnsafe`,
  jvm: String.raw`executeQuery|executeUpdate|executeLargeUpdate|execute|addBatch|prepareStatement|createQuery|createNativeQuery`,
  ruby: String.raw`where|having|order|group|joins|find_by_sql|exec_query|execute|select_all|select_value`,
  php: String.raw`query|exec|prepare`,
  python: String.raw`execute|executemany|executescript|raw|text`,
};
export const RUBY_FRAGMENT = String.raw`\b(?:select|order|reorder|group|pluck|from|joins|having|where)\b`;
/** A complete "..." or '...' literal that contains `inner`. */
const quoted = (inner: string) => String.raw`(?:"[^"]*${inner}[^"]*"|'[^']*${inner}[^']*')`;
/** A Python f-string that contains `inner` and then a {placeholder}. */
const fString = (inner: string) => String.raw`f(?:"[^"]*${inner}[^"]*\{|'[^']*${inner}[^']*\{)`;
/** A Python string built from values: an f-string, or a literal followed by %, + or .format(. */
const PY_BUILT = String.raw`(?:f["']|(?:"[^"]*"|'[^']*')\s*(?:%|\+|\.format\s*\())`;
/** Two SQL keywords that belong together, so an English sentence rarely matches. */
export const SQL_PAIR = String.raw`(?:\bSELECT\s[^"'\x60]*?\bFROM\s+[\w."\x60\[]|\bINSERT\s+INTO\s+[\w."\x60\[]|\bUPDATE\s+[\w."\x60\[]+\s+SET\s|\bDELETE\s+FROM\s+[\w."\x60\[])`;
const SQL_RECOMMENDATION =
  "Pass values as query parameters (placeholders such as ?, $1, %s or @name) instead of building the SQL string from them.";
export const SHELL_CALLS = {
  python: String.raw`run|call|check_call|check_output|Popen`,
  go: String.raw`\bexec\.Command(?:Context)?\s*\(\s*(?:\w+\s*,\s*)?"(?:sh|bash|zsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh)"\s*,\s*"(?:-c|\/c|\/C|-Command)"\s*,`,
  jvm: String.raw`\bRuntime\.getRuntime\(\)\.exec\s*\(`,
  cs: String.raw`\bProcess\.Start\s*\(\s*"(?:cmd(?:\.exe)?|bash|sh|powershell(?:\.exe)?|pwsh)"\s*,`,
  ruby: String.raw`Open3\.(?:capture2e?|capture3|popen2e?|popen3)`,
  php: String.raw`shell_exec|exec|system|passthru|popen|proc_open`,
};
const NOSQL_RECOMMENDATION =
  "Do not build $where or $function JavaScript from request values; use normal query operators ({ field: { $gt: value } }) with typed values.";
const SHELL_RECOMMENDATION =
  "Run the program directly with an argument list and no shell, or validate the value against an allow-list first.";

export const LANGUAGE_RULES: readonly LanguageRule[] = [
  // ── SQL built from strings ─────────────────────────────────────────────────────────────────────
  {
    id: "ANVIL-R007",
    severity: "high",
    confidence: "high",
    title: "SQL statement built from a string with values in it",
    extensions: PY,
    pattern: new RegExp(
      String.raw`\.(?:${SQL_METHODS.python})\s*\(\s*(?:${fString(SQL)}|${quoted(SQL)}\s*(?:%\s*[\w(]|\+\s*\w|\.format\s*\())`,
      "i"
    ),
    recommendation: SQL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R007",
    severity: "high",
    confidence: "high",
    title: "SQL statement built from a string with values in it",
    extensions: GO,
    pattern: new RegExp(
      String.raw`\.(?:Query|QueryRow|Exec|QueryContext|QueryRowContext|ExecContext|Raw)\s*\(\s*(?:ctx\s*,\s*)?(?:fmt\.Sprintf\s*\(\s*"[^"]*${SQL}|"[^"]*${SQL}[^"]*"\s*\+)`,
      "i"
    ),
    recommendation: SQL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R007",
    severity: "high",
    confidence: "high",
    title: "SQL statement built from a string with values in it",
    extensions: JVM,
    pattern: new RegExp(String.raw`\.(?:${SQL_METHODS.jvm})\s*\(\s*"[^"]*${SQL}[^"]*(?:"\s*\+|\$\{?\w)`, "i"),
    recommendation: SQL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R007",
    severity: "high",
    confidence: "high",
    title: "SQL statement built from a string with values in it",
    extensions: CS,
    pattern: new RegExp(
      String.raw`(?:new\s+\w*(?:Sql|Npgsql|MySql|Sqlite|OleDb|Odbc)Command\s*\(|\.(?:FromSqlRaw|ExecuteSqlRaw|ExecuteSqlRawAsync|Query|QueryAsync|Execute|ExecuteAsync)\s*(?:<[^>]*>)?\s*\()\s*(?:\$@?"[^"]*${SQL}[^"]*\{|"[^"]*${SQL}[^"]*"\s*\+)`,
      "i"
    ),
    recommendation: SQL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R007",
    severity: "high",
    confidence: "high",
    title: "SQL statement built from a string with values in it",
    extensions: RB,
    // A fragment without SQL syntax gets the advisory rule until request flow is known.
    pattern: new RegExp(
      String.raw`(?:\.(?:find_by_sql|exec_query|execute|select_all|select_value)|${RUBY_FRAGMENT}(?=\s*\(?\s*"[^"#]*(?:[=<>]|\b(?:SELECT|INSERT|UPDATE|DELETE|WHERE|FROM|LIKE|IN|JOIN|GROUP|ORDER|HAVING)\b)))\s*\(?\s*"[^"]*#\{`,
      "i"
    ),
    recommendation: 'Use placeholders (where("name = ?", name)) or a hash condition instead of interpolating values.',
  },
  {
    id: "ANVIL-R007",
    severity: "high",
    confidence: "high",
    title: "SQL statement built from a string with values in it",
    extensions: PHP,
    pattern: new RegExp(
      String.raw`(?:\bmysqli?_query\s*\(\s*\$\w+\s*,|->(?:${SQL_METHODS.php})\s*\()\s*(?:"[^"]*${SQL}[^"]*\$\w|${quoted(SQL)}\s*\.\s*\$)`,
      "i"
    ),
    recommendation: SQL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R007",
    severity: "high",
    confidence: "high",
    title: "SQL statement built from a string with values in it",
    extensions: JS,
    pattern: new RegExp(
      String.raw`\.(?:${SQL_METHODS.js})\s*\(\s*(?:\x60[^\x60]*${SQL}[^\x60]*\$\{|${quoted(SQL)}\s*\+)`,
      "i"
    ),
    recommendation: SQL_RECOMMENDATION,
  },

  // SQL text built from values outside the execute call (`q = "... WHERE id = '$id'"`, then query(q)).
  // Advisory: the statement may be run elsewhere, so this is medium and never blocks on its own.
  {
    id: "ANVIL-R007",
    severity: "medium",
    confidence: "medium",
    title: "SQL text built from values (check where it is executed)",
    extensions: PY,
    pattern: new RegExp(
      String.raw`(?:${fString(SQL_PAIR)}|${quoted(SQL_PAIR)}\s*(?:%\s*[\w(]|\+\s*\w|\.format\s*\())`,
      "i"
    ),
    recommendation: SQL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R007",
    severity: "medium",
    confidence: "medium",
    title: "SQL text built from values (check where it is executed)",
    extensions: PHP,
    pattern: new RegExp(String.raw`(?:"[^"]*${SQL_PAIR}[^"]*\$\w|${quoted(SQL_PAIR)}\s*\.\s*\$)`, "i"),
    recommendation: SQL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R007",
    severity: "medium",
    confidence: "medium",
    title: "SQL text built from values (check where it is executed)",
    extensions: [...JVM, ...CS, ...GO, ...JS],
    pattern: new RegExp(
      String.raw`(?:"[^"]*${SQL_PAIR}[^"]*"\s*\+\s*\w|\$@?"[^"]*${SQL_PAIR}[^"]*\{|(?<![\w$.])\x60[^\x60]*${SQL_PAIR}[^\x60]*\$\{|fmt\.Sprintf\s*\(\s*"[^"]*${SQL_PAIR})`,
      "i"
    ),
    recommendation: SQL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R007",
    severity: "medium",
    confidence: "medium",
    title: "SQL text built from values (check where it is executed)",
    extensions: [".kt", ".kts"],
    pattern: new RegExp(String.raw`"[^"]*${SQL_PAIR}[^"]*\$\{?\w`, "i"),
    recommendation: SQL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R007",
    severity: "medium",
    confidence: "medium",
    title: "SQL text built from values (check where it is executed)",
    extensions: RB,
    pattern: new RegExp(String.raw`"[^"]*${SQL_PAIR}[^"]*#\{`, "i"),
    recommendation: SQL_RECOMMENDATION,
  },

  // ── Shell command built from strings ───────────────────────────────────────────────────────────
  {
    id: "ANVIL-R008",
    severity: "high",
    confidence: "high",
    title: "Shell command built from a string with values in it",
    extensions: PY,
    pattern: new RegExp(
      String.raw`\bos\.(?:system|popen)\s*\(\s*${PY_BUILT}|\bsubprocess\.(?:getoutput|getstatusoutput)\s*\(\s*${PY_BUILT}|\bsubprocess\.(?:${SHELL_CALLS.python})\s*\(\s*${PY_BUILT}.*\bshell\s*=\s*True\b`
    ),
    recommendation: SHELL_RECOMMENDATION,
  },

  {
    id: "ANVIL-R008",
    severity: "high",
    confidence: "high",
    title: "Shell command built from a string with values in it",
    extensions: GO,
    pattern: new RegExp(String.raw`${SHELL_CALLS.go}\s*(?:fmt\.Sprintf\s*\(|"[^"]*"\s*\+|\w+\s*\+)`),
    recommendation: SHELL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R008",
    severity: "high",
    confidence: "high",
    title: "Shell command built from a string with values in it",
    extensions: JVM,
    pattern: new RegExp(String.raw`${SHELL_CALLS.jvm}\s*(?:"[^"]*(?:"\s*\+|\$\{?\w)|\w+\s*\+)`),
    recommendation: SHELL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R008",
    severity: "high",
    confidence: "high",
    title: "Shell command built from a string with values in it",
    extensions: CS,
    pattern: new RegExp(String.raw`${SHELL_CALLS.cs}\s*(?:\$@?"[^"]*\{|"[^"]*"\s*\+)`, "i"),
    recommendation: SHELL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R008",
    severity: "high",
    confidence: "high",
    title: "Shell command built from a string with values in it",
    extensions: RB,
    pattern: new RegExp(
      String.raw`\b(?:system|exec|spawn)\s*\(?\s*"[^"]*#\{|\b(?:IO\.popen|${SHELL_CALLS.ruby})\s*\(\s*"[^"]*#\{`
    ),
    recommendation: SHELL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R008",
    severity: "high",
    confidence: "high",
    title: "Shell command built from a string with values in it",
    extensions: RB,
    // Backticks inside a quoted message ("run `#{cmd}` first") are Markdown, not a shell call.
    outsideStrings: true,
    pattern: /(?:^|[\s=(,[{!])(?:\x60[^\x60]*#\{[^\x60]*\x60|%x[({[][^)}\]]*#\{)/,
    recommendation: SHELL_RECOMMENDATION,
  },

  {
    id: "ANVIL-R008",
    severity: "high",
    confidence: "high",
    title: "Shell command built from a string with values in it",
    extensions: PHP,
    pattern: new RegExp(
      String.raw`\b(?:${SHELL_CALLS.php})\s*\(\s*(?:"[^"]*\$\w|(?:"[^"]*"|'[^']*')\s*\.\s*\$|\$\w+\s*\.)`
    ),
    recommendation: SHELL_RECOMMENDATION,
  },

  // ── Evaluating a non-literal string ────────────────────────────────────────────────────────────
  {
    id: "ANVIL-R009",
    severity: "high",
    confidence: "high",
    title: "Code evaluated from a non-literal string",
    extensions: PY,
    pattern: /(?<![\w.])(?:eval|exec)\s*\(\s*(?!["')]|\s*\)|compile\b)[\w[(]/,
    recommendation: "Parse the value (ast.literal_eval, json.loads) or dispatch to allow-listed functions instead.",
  },
  {
    id: "ANVIL-R009",
    severity: "high",
    confidence: "high",
    title: "Code evaluated from a non-literal string",
    extensions: PHP,
    pattern: /(?<![\w>$:])eval\s*\(\s*(?!["'])/,
    recommendation: "Remove eval; dispatch to allow-listed functions or parse the data format instead.",
  },

  // ── Known-unsafe deserialization ───────────────────────────────────────────────────────────────
  {
    id: "ANVIL-R010",
    severity: "high",
    confidence: "high",
    title: "Known-unsafe deserializer",
    extensions: CS,
    pattern: /\bnew\s+(?:BinaryFormatter|NetDataContractSerializer|SoapFormatter|LosFormatter)\s*\(/,
    recommendation: "BinaryFormatter-style serializers run code from the data. Use System.Text.Json or a typed DTO.",
  },
  {
    id: "ANVIL-R010",
    severity: "high",
    confidence: "high",
    title: "Known-unsafe deserializer on request data",
    extensions: PHP,
    pattern: /\bunserialize\s*\(\s*\$_(?:GET|POST|REQUEST|COOKIE|SERVER)\b/,
    recommendation: "Never unserialize request data. Use json_decode and validate the result.",
  },
  {
    id: "ANVIL-R010",
    severity: "high",
    confidence: "high",
    title: "Known-unsafe deserializer on request data",
    extensions: PY,
    pattern: /\b(?:pickle|cPickle|dill|marshal)\.loads?\s*\(\s*(?:request\.|flask\.request\.|self\.request\.)/,
    recommendation: "Never unpickle request data. Use json and validate the result.",
  },
  {
    id: "ANVIL-R010",
    severity: "medium",
    confidence: "medium",
    title: "Unsafe YAML loader",
    extensions: PY,
    pattern:
      /\byaml\.(?:load|load_all)\s*\([^)]*\bLoader\s*=\s*(?:yaml\.)?(?:Unsafe)?Loader\b|\byaml\.unsafe_load(?:_all)?\s*\(/,
    recommendation: "Use yaml.safe_load; the full Loader can build arbitrary Python objects.",
  },

  // ── TLS verification switched off ──────────────────────────────────────────────────────────────
  {
    id: "ANVIL-R011",
    severity: "high",
    confidence: "high",
    title: "TLS certificate verification disabled",
    extensions: PY,
    pattern:
      /\b(?:requests|httpx|session|client|self\.session)\.(?:get|post|put|patch|delete|head|request|Client|AsyncClient)\s*\([^#]*\bverify\s*=\s*False\b|\bssl\._create_unverified_context\b/,
    recommendation: "Keep verification on; point verify= at a CA bundle if you need a private CA.",
  },
  {
    id: "ANVIL-R011",
    severity: "high",
    confidence: "high",
    title: "TLS certificate verification disabled",
    extensions: GO,
    pattern: /\bInsecureSkipVerify\s*:\s*true\b/,
    recommendation: "Keep verification on; add your CA to RootCAs if you need a private CA.",
  },
  {
    id: "ANVIL-R011",
    severity: "high",
    confidence: "high",
    title: "TLS certificate verification disabled",
    extensions: JS,
    pattern:
      /\brejectUnauthorized\s*:\s*false\b|(?:\bNODE_TLS_REJECT_UNAUTHORIZED\b|\[\s*(["'])NODE_TLS_REJECT_UNAUTHORIZED\1\s*\])\s*=\s*(?:"0"|'0')/,
    recommendation: "Keep verification on; pass the CA with the ca option if you need a private CA.",
  },
  {
    id: "ANVIL-R011",
    severity: "high",
    confidence: "high",
    title: "TLS certificate verification disabled",
    extensions: CS,
    pattern:
      /ServerCertificate(?:Custom)?ValidationCallback\s*=\s*(?:\([^)]*\)|\w+)\s*=>\s*true\b|DangerousAcceptAnyServerCertificateValidator/,
    recommendation: "Keep verification on; validate against your CA in the callback if you need a private CA.",
  },

  // ── NoSQL queries that run JavaScript built from values (MongoDB $where, $function) ─────────────
  {
    id: "ANVIL-R012",
    severity: "high",
    confidence: "high",
    title: "NoSQL query runs JavaScript built from values",
    extensions: JS,
    pattern:
      /["']?\$(?:where|function|accumulator)["']?\s*:\s*(?:\{\s*["']?(?:body|init|accumulate|merge|finalize)["']?\s*:\s*)?(?:\x60[^\x60]*\$\{|(?:"[^"]*"|'[^']*')\s*\+\s*[\w$(]|[\w$.]+\s*\+\s*["'\x60])/,
    recommendation: NOSQL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R012",
    severity: "high",
    confidence: "high",
    title: "NoSQL query runs JavaScript built from values",
    extensions: PY,
    pattern:
      /["']\$(?:where|function|accumulator)["']\s*:\s*(?:[rR]?[fF][rR]?["']|(?:"[^"]*"|'[^']*')\s*(?:\+|%)\s*[\w(]|(?:"[^"]*"|'[^']*')\.format\s*\()/,
    recommendation: NOSQL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R012",
    severity: "high",
    confidence: "high",
    title: "NoSQL query runs JavaScript built from values",
    extensions: PHP,
    pattern: /["']\$(?:where|function)["']\s*=>\s*(?:"[^"]*\$\w|'[^']*'\s*\.\s*\$|"[^"]*"\s*\.\s*\$)/,
    recommendation: NOSQL_RECOMMENDATION,
  },
  {
    id: "ANVIL-R007",
    extensions: RS,
    severity: "high",
    confidence: "medium",
    title: "Built SQL passed to a database",
    pattern: /query|execute|prepare/,
    recommendation: "Use sqlx::query with placeholders and .bind(value).",
  },
  {
    id: "ANVIL-R008",
    extensions: RS,
    severity: "high",
    confidence: "medium",
    title: "Built command passed to a shell",
    pattern: /Command::new/,
    recommendation: "Use Command::new with a fixed program and pass values with .arg(value).",
  },
  {
    id: "ANVIL-R011",
    extensions: RS,
    severity: "high",
    confidence: "high",
    title: "TLS certificate checks disabled",
    pattern: /danger_accept_invalid_certs/,
    recommendation: "Remove danger_accept_invalid_certs(true) and configure a trusted certificate.",
  },
  {
    id: "ANVIL-R013",
    severity: "medium",
    confidence: "low",
    extensions: RB,
    title: "Interpolated ActiveRecord query fragment",
    pattern: new RegExp(String.raw`${RUBY_FRAGMENT}\s*\(?\s*"[^"]*#\{`),
    recommendation: "Allow-list column names and sort directions. Bind condition values with placeholders or hashes.",
  },
];

/**
 * A cheap test each line must pass before a rule's full pattern runs. Most lines contain none of
 * these words, so the gate stays fast on large repositories.
 */
export const RULE_HINTS: Readonly<Record<string, RegExp>> = {
  "ANVIL-R007": /select|insert|update|delete|where|having|order|group|joins|_sql|exec_query|execute/i,
  "ANVIL-R008": /system|exec|popen|subprocess|spawn|Command|Process|`|%x|passthru|proc_open|Open3|getoutput/,
  "ANVIL-R009": /eval|exec/,
  "ANVIL-R010": /Formatter|Serializer|unserialize|pickle|cPickle|dill|marshal|yaml/,
  "ANVIL-R011": /verify|Verify|rejectUnauthorized|REJECT_UNAUTHORIZED|Certificate|unverified/,
  "ANVIL-R012": /\$where|mapReduce|\$function|\$accumulator/,
  "ANVIL-R013": /#\{/,
};

/** Line-comment prefix per extension, used to skip commented-out code. */
export function isCommentLine(extension: string, line: string): boolean {
  const trimmed = line.trimStart();
  if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*"))
    return extension !== ".py" && extension !== ".rb";
  if (trimmed.startsWith("#")) return extension === ".py" || extension === ".rb" || extension === ".php";
  return false;
}

/** Tests, fixtures and examples: the language rules are about code that ships. */
export function isTestOrExamplePath(file: string): boolean {
  return (
    /(?:^|\/)(?:tests?|spec|specs|__tests__|testdata|test-data|fixtures?|examples?|docs?|benchmarks?|playgrounds?|samples?|demos?)\//i.test(
      file
    ) ||
    /(?:^|\/)(?:test_[^/]*\.py|[^/]*_test\.(?:py|go|rb)|[^/]*_spec\.rb|[^/]*Tests?\.(?:java|kt|cs)|[^/]*\.(?:test|spec)\.[cm]?[jt]sx?|conftest\.py)$/i.test(
      file
    )
  );
}

/** Blank out "..." and '...' literals (keeping length) so a pattern sees only code. */
export function blankQuotedStrings(line: string): string {
  return line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, (literal) => " ".repeat(literal.length));
}

/**
 * Line indexes that sit inside a multi-line string (Ruby/PHP heredocs, Python triple-quoted strings).
 * Text there is documentation or a message, not code, so the language rules skip it.
 */
const C_STYLE = new Set([
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".java",
  ".kt",
  ".kts",
  ".cs",
  ".go",
  ".php",
  ".swift",
  ".rs",
]);

/**
 * Line indexes that sit wholly inside a C-style block comment (commented-out code such as a
 * \`/* ... *\/\` around an old implementation). Quoted strings and template literals on a line are
 * blanked first, so a glob like "src/**\/*.ts" does not open a comment.
 */
export function blockCommentLines(extension: string, lines: readonly string[]): Set<number> {
  const inside = new Set<number>();
  if (!C_STYLE.has(extension)) return inside;
  let open = false;
  lines.forEach((line, index) => {
    let rest = blankQuotedStrings(line).replace(/\x60(?:[^\x60\\]|\\.)*\x60/g, (literal) => " ".repeat(literal.length));
    const startedInside = open;
    let codeSeen = false;
    for (;;) {
      if (open) {
        const end = rest.indexOf("*/");
        if (end === -1) break;
        rest = rest.slice(end + 2);
        open = false;
        continue;
      }
      const lineComment = rest.indexOf("//");
      const start = rest.indexOf("/*");
      if (start === -1 || (lineComment !== -1 && lineComment < start)) {
        if ((lineComment === -1 ? rest : rest.slice(0, lineComment)).trim()) codeSeen = true;
        break;
      }
      if (rest.slice(0, start).trim()) codeSeen = true;
      open = true;
      rest = rest.slice(start + 2);
    }
    if (startedInside && !codeSeen) inside.add(index);
  });
  return inside;
}

export function multilineStringLines(extension: string, lines: readonly string[]): Set<number> {
  const inside = new Set<number>();
  if (extension === ".rb" || extension === ".php") {
    let terminator: string | undefined;
    lines.forEach((line, index) => {
      if (terminator !== undefined) {
        if (line.trim() === terminator || line.trim() === `${terminator};`) terminator = undefined;
        else inside.add(index);
        return;
      }
      const start =
        extension === ".rb"
          ? /<<[~-]?(["'`]?)([A-Z_][A-Z0-9_]*)\1/.exec(line)
          : /<<<\s*(["']?)([A-Za-z_]\w*)\1\s*$/.exec(line);
      if (start?.[2]) terminator = start[2];
    });
  } else if (extension === ".py") {
    let open: string | undefined;
    lines.forEach((line, index) => {
      let rest = line;
      let wasInside = open !== undefined;
      let codeSeen = false;
      for (;;) {
        if (open) {
          const end = rest.indexOf(open);
          if (end === -1) break;
          rest = rest.slice(end + 3);
          open = undefined;
          continue;
        }
        const match = /("""|''')/.exec(rest);
        if (!match) {
          if (rest.trim()) codeSeen = true;
          break;
        }
        if (rest.slice(0, match.index).trim()) codeSeen = true;
        open = match[1];
        rest = rest.slice(match.index + 3);
      }
      if (wasInside || (open !== undefined && !codeSeen)) inside.add(index);
    });
  }
  return inside;
}
