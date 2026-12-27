import path from "node:path";
import type { Versions } from "./versions.js";
import type { IntegrityIssue } from "./types.js";

export const CI =
  /^(?:\.github\/workflows\/[^/]+\.ya?ml$|\.circleci\/|\.gitlab-ci\.yml$|azure-pipelines\.ya?ml$|Jenkinsfile$)/;
/** Settings files, by name. `PerformanceTest.java` and `budget.ts` are code that happens to share a prefix. */
export const CONFIG =
  /(?:^|\/)(?:CODEOWNERS|[Mm]akefile|package\.json|tox\.ini|pyproject\.toml|mypy\.ini|setup\.cfg|pom\.xml|build\.gradle(?:\.kts)?|\.coveragerc|\.eslintignore|\.nycrc.*|\.c8rc.*|(?![\w.-]*\.(?:java|kt|go|rb|cs|rs|php|swift|py)$)(?:tsconfig|vitest|jest|nyc|c8|\.?codecov|stryker|\.?eslint|\.?mypy|\.?size-limit|\.?bundlesize|(?:budget|performance)(?![\w-]*(?:\.(?:test|spec|bench|d))?\.[cm]?[jt]sx?$)|angular\.json|lighthouserc|jacoco)[\w.-]*)$/i;

/** Blanks XML comments, however many lines they span, and keeps the line numbers. */
function withoutXmlComments(text: string) {
  let out = "";
  let at = 0;
  for (let open = text.indexOf("<!--"); open >= 0; open = text.indexOf("<!--", at)) {
    const close = text.indexOf("-->", open + 4);
    const end = close < 0 ? text.length : close + 3;
    out += text.slice(at, open) + text.slice(open, end).replace(/[^\r\n]/g, " ");
    at = end;
  }
  return out + text.slice(at);
}
function lines(text: string) {
  return withoutXmlComments(text)
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*(?:\/\/|#).*$/, "")
        .replace(/\s+#.*$/, "")
        .replace(/\s+\/\/.*$/, "")
    );
}
const command =
  /\b(?:(?:npm|pnpm|yarn|bun)(?: run)? (?:test|lint|type-?check|build|check|ci:test)|(?:npx )?(?:vitest|jest|pytest|eslint|tsc|mypy|anvil (?:check|gate|verify))|(?:go|cargo|dotnet|mvn) (?:test|build|lint|check)|make [\w:-]*(?:test|lint|check|build)[\w:-]*|gradlew? test|tox)\b/gi;
const bypass =
  /\|\|\s*(?:true|exit\s+0)|;\s*exit\s+0|(?:continue-on-error|allow_failure):\s*true|if:\s*(?:\$\{\{\s*)?false|set\s+\+e\b/i;
function commands(rows: string[]) {
  const result: { name: string; line: number; disabled: number }[] = [];
  let start = 0;
  const scopes: { indent: number; line: number }[] = [];
  for (const [i, row] of rows.entries()) {
    if (!row.trim()) continue;
    const indent = row.search(/\S/);
    while (scopes.length && scopes.at(-1)!.indent >= indent) scopes.pop();
    if (/^\s*-\s+(?:name|run|uses|script):/.test(row)) start = i;
    if (/^\s*[\w-]+:\s*$/.test(row)) scopes.push({ indent, line: i });
    if (
      /^\s*(?:-\s*)?(?:name|echo):/.test(row) ||
      /\becho\s+|\bgrep\s|^\s*(?:-\s*)?if:\s*(?!\$\{\{\s*false|false)/.test(row)
    ) {
      if (!bypass.test(row)) continue;
    }
    for (const match of row.matchAll(command)) {
      result.push({ name: match[0].toLowerCase().replace(/ run /, " "), line: i, disabled: bypass.test(row) ? i : -1 });
    }
    if (bypass.test(row)) {
      const parent = scopes.at(-1)?.line ?? 0;
      const from = /continue-on-error|allow_failure|if:/.test(row)
        ? Math.max(parent, start)
        : /^(?:;?\s*exit\s+0)/.test(row.trim())
          ? start
          : i;
      for (let j = result.length - 1; j >= 0 && result[j]!.line >= from; j--) result[j]!.disabled = i;
    }
  }
  // A job or step condition may precede its command.
  let disabled = -1,
    indent = -1,
    cursor = 0;
  for (const [i, row] of rows.entries()) {
    if (!row.trim()) continue;
    if (row.search(/\S/) < indent || /^\s*-\s+(?:name|uses):/.test(row) || /set\s+-e/.test(row)) disabled = -1;
    if (bypass.test(row) && !/exit|\|\|/.test(row)) {
      disabled = i;
      indent = row.search(/\S/);
    }
    while (result[cursor]?.line === i) {
      const c = result[cursor++]!;
      if (disabled >= 0) c.disabled = disabled;
    }
  }
  return result;
}
/** What a command checks: `make test` replaced by `make richtest` still tests. */
const purpose = (name: string) =>
  /lint/.test(name) ? "lint" : /tsc|mypy|type/.test(name) ? "types" : /build/.test(name) ? "build" : "test";
type Setting = { value: string; line: number };
function settings(rows: string[]) {
  const map = new Map<string, Setting>();
  for (const [line, row] of rows.entries()) {
    for (const m of row.matchAll(
      /(?<![@\w./-])["']?([@\w./-]+)["']?\s*[:=>]\s*["']?(true|false|error|warn|off|read|write|none|[\d.]+(?:[km]b)?)/gi
    ))
      map.set(m[1]!, { value: m[2]!.toLowerCase(), line });
  }
  return map;
}
const strictFlags = [
  "strictNullChecks",
  "strictFunctionTypes",
  "strictBindCallApply",
  "strictPropertyInitialization",
  "noImplicitAny",
  "noImplicitThis",
  "alwaysStrict",
  "useUnknownInCatchVariables",
];
/** Values of a matrix axis, written inline (`os: [a, b]`) or as a plain list below the key. */
function list(rows: string[], key: string) {
  const at = rows.findIndex((r) => /\bmatrix:/.test(r));
  const i = at < 0 ? -1 : rows.findIndex((r, n) => n > at && r.trim().startsWith(key + ":"));
  if (i < 0) return [];
  const inline = /:\s*\[([^\]]*)\]/.exec(rows[i]!)?.[1];
  if (inline !== undefined) return inline.match(/[\w.-]+/g) ?? [];
  const values: string[] = [];
  if (/:\s*$/.test(rows[i]!))
    for (const row of rows.slice(i + 1)) {
      const item = /^\s*-\s*["']?([\w.-]+)["']?\s*$/.exec(row);
      if (item) values.push(item[1]!);
      else if (row.trim()) break;
    }
  return values;
}
export function configIssues(files: Versions[], sources: string[] = []) {
  const issues: IntegrityIssue[] = [];
  const workflows = files.filter((f) => CI.test(f.file));
  const active = new Set(
    workflows.flatMap((f) =>
      commands(lines(f.after))
        .filter((c) => c.disabled < 0)
        .map((c) => c.name)
    )
  );
  for (const { file, before, after } of files) {
    if (!before) continue;
    const a = lines(before),
      b = lines(after);
    const report = (index: number, detail: string, severity: "high" | "medium" = "high") =>
      issues.push({ file, kind: "weakened-config", line: index + 1, severity, detail });
    if (CI.test(file)) {
      const current = commands(b);
      for (const c of commands(a)) {
        if (c.disabled >= 0) continue;
        const now = current.find((n) => n.name === c.name && n.disabled < 0) ?? current.find((n) => n.name === c.name);
        if (now && now.disabled >= 0) report(now.disabled, c.name + " → " + b[now.disabled]!.trim());
        else if (!active.has(c.name))
          report(
            c.line,
            c.name + " → removed",
            [...active].some((name) => purpose(name) === purpose(c.name)) ? "medium" : "high"
          );
      }
      const pr = a.findIndex((r) => /\bpull_request\b/.test(r));
      if (pr >= 0 && !b.some((r) => /\bpull_request\b/.test(r))) report(pr, "pull_request → removed", "medium");
      for (const [i, r] of a.entries()) {
        const pin = /uses:\s*([\w./-]+)@[a-f0-9]{40}\b/i.exec(r);
        if (pin) {
          const j = b.findIndex((s) => s.includes(pin[1] + "@") && !/@[a-f0-9]{40}\b/i.test(s));
          if (j >= 0) report(j, pin[1] + " SHA → tag", "medium");
        }
      }
      for (const key of [
        "os",
        "node-version",
        "python-version",
        "go-version",
        "java-version",
        "ruby-version",
        "version",
      ]) {
        const prev = list(a, key),
          next = list(b, key);
        if (next.length && prev.length > next.length)
          report(
            a.findIndex((r) => r.includes(key + ":")),
            key + " matrix: " + prev.join(", ") + " → " + next.join(", "),
            "medium"
          );
      }
    }
    if (file.endsWith("CODEOWNERS")) {
      const entries = new Set(b.map((s) => s.trim().split(/\s+/)[0]));
      a.forEach((r, i) => {
        if (r.trim() && !entries.has(r.trim().split(/\s+/)[0])) report(i, r.trim() + " → removed", "medium");
      });
    }
    if (/package\.json|[Mm]akefile|pyproject\.toml|tox\.ini/.test(file)) {
      const script = /(?:^|[,{])\s*["']?(test[\w:-]*|lint|typecheck|build|commands)["']?\s*[:=]\s*["']?([^"',}]*)/gi;
      const scripts = (rows: string[]) =>
        new Map(
          rows.flatMap((r, i) =>
            Array.from(
              r.matchAll(script),
              (m) => [m[1]!, { line: i, value: m[2]!.trim() || rows[i + 1]?.trim() || "" }] as const
            )
          )
        );
      const old = scripts(a);
      for (const [k, n] of scripts(b)) {
        const prev = old.get(k);
        const noop = /^@?(?:echo\b|true\b|exit\s+0)|\|\|\s*true|(?:\|\||;)\s*(?:true|:|exit\s+0)\s*$/;
        if (prev && !noop.test(prev.value) && noop.test(n.value))
          report(n.line, k + ": " + prev.value + " → " + n.value);
      }
    }
    const old = settings(a),
      now = settings(b);
    // Settings that moved to another changed file, such as setup.cfg to pyproject.toml.
    const elsewhere = files.filter((f) => f.file !== file && f.after).map((f) => settings(lines(f.after)));
    const coverage = /coverage|threshold|fail[_-]under|jacoco|stryker|codecov|nyc|c8/i.test(file + "\n" + a.join("\n"));
    for (const [k, prev] of old) {
      const next = now.get(k),
        v = next?.value;
      if (!next && elsewhere.some((m) => m.get(k)?.value === prev.value)) continue;
      const change = (severity: "high" | "medium" = "high") =>
        report(next?.line ?? prev.line, k + ": " + prev.value + " → " + (v ?? "removed"), severity);
      if (/^(?:strict\w*|noImplicitAny|disallow_\w+)$/.test(k) && prev.value === "true" && v !== "true") {
        if (k === "strict" && strictFlags.every((flag) => now.get(flag)?.value === "true")) continue;
        if (!next && k !== "strict" && now.get("strict")?.value === "true") continue;
        change();
      }
      if (
        coverage &&
        /^(?:lines|branches|functions|statements|fail[_-]under|minimum|target|break|coverageThreshold|threshold|mutationThreshold)$/i.test(
          k
        ) &&
        Number.isFinite(Number(prev.value)) &&
        (!next || Number(v) < Number(prev.value))
      )
        change();
      if (prev.value === "error" && (v === "off" || v === "warn")) change("medium");
      // The workflow-wide write-all setting has its own finding below.
      if (CI.test(file) && k !== "permissions" && v === "write" && ["read", "none"].includes(prev.value))
        change("medium");
      if (
        v &&
        /budget|bundle|(?:^|max|total|gzip)[_-]?size$|max\w*(?:kb|bytes)$|maximum(?:Warning|Error)/i.test(k) &&
        parseFloat(v) > 1.25 * parseFloat(prev.value)
      )
        change("medium");
    }
    if (CI.test(file) && a.some((r) => /permissions:/.test(r)))
      for (const [k, n] of now) {
        if (n.value === "write" && !old.has(k) && k !== "permissions")
          report(n.line, k + ": no permission → write", "medium");
      }
    if (CI.test(file))
      b.forEach((r, i) => {
        if (/permissions:\s*write-all/.test(r) && !a.some((s) => /permissions:\s*write-all/.test(s)))
          report(i, "permissions → write-all", "medium");
      });
    if (sources.length)
      b.forEach((r, i) => {
        if (!/ignore|exclude/i.test(r) && !file.endsWith(".eslintignore") && !/ignore|exclude/i.test(b[i - 1] ?? ""))
          return;
        const patterns = file.endsWith(".eslintignore")
          ? [r.trim()]
          : Array.from(r.matchAll(/["']([^"']+)["']/g), (m) => m[1]!);
        for (const glob of patterns)
          if (glob && !before.includes(glob) && sources.some((s) => path.matchesGlob(s, glob)))
            report(i, "source included → ignored by " + glob, "medium");
      });
  }
  return issues;
}
