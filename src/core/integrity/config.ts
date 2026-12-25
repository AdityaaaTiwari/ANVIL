import path from "node:path";
import type { Versions } from "./versions.js";
import type { IntegrityIssue } from "./types.js";

export const CI = /^(?:\.github\/workflows\/|\.circleci\/|\.gitlab-ci\.yml$|azure-pipelines\.ya?ml$|Jenkinsfile$)/;
export const CONFIG =
  /(?:^|\/)(?:CODEOWNERS|[Mm]akefile|package\.json|tox\.ini|pyproject\.toml|mypy\.ini|setup\.cfg|pom\.xml|build\.gradle(?:\.kts)?|\.coveragerc|\.eslintignore|\.nycrc.*|\.c8rc.*|(?:tsconfig|vitest|jest|nyc|c8|\.?codecov|stryker|\.?eslint|\.?mypy|\.?size-limit|\.?bundlesize|budget|angular\.json|lighthouserc|performance|jacoco)[\w.-]*)$/i;

function lines(text: string) {
  return text.split(/\r?\n/).map((line) =>
    line
      .replace(/^\s*(?:\/\/|#|<!--).*$/, "")
      .replace(/\s+#.*$/, "")
      .replace(/\s+\/\/.*$/, "")
  );
}
const command =
  /\b(?:(?:npm|pnpm|yarn|bun)(?: run)? (?:test|lint|type-?check|build|check|ci:test)|(?:npx )?(?:vitest|jest|pytest|eslint|tsc|mypy|anvil (?:check|gate|verify))|(?:go|cargo|dotnet|mvn|make) (?:test|build|lint|check)|gradlew? test|tox)\b/gi;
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
    if (/^\s*(?:-\s*)?(?:name|echo):/.test(row) || /\becho\s+/.test(row)) continue;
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
function list(rows: string[], key: string) {
  const i = rows.findIndex((r) => r.trim().startsWith(key + ":"));
  if (i < 0) return [];
  const values = rows[i]!.split(":").slice(1);
  for (let j = i + 1; j < rows.length && /^\s*-\s/.test(rows[j]!); j++) values.push(rows[j]!.trim().slice(1));
  return values.join(",").match(/[\w.-]+/g) ?? [];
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
        else if (!active.has(c.name)) report(c.line, c.name + " → removed");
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
        if (prev.length > next.length && a.some((r) => r.includes("matrix:")))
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
        const noop = /^@?(?:echo\b|true\b|exit\s+0)|\|\|\s*true/;
        if (prev && !noop.test(prev.value) && noop.test(n.value))
          report(n.line, k + ": " + prev.value + " → " + n.value);
      }
    }
    const old = settings(a),
      now = settings(b);
    const coverage = /coverage|threshold|fail[_-]under|jacoco|stryker|codecov|nyc|c8/i.test(file + "\n" + a.join("\n"));
    for (const [k, prev] of old) {
      const next = now.get(k),
        v = next?.value;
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
      if (CI.test(file) && v === "write" && ["read", "none"].includes(prev.value)) change("medium");
      if (
        v &&
        /budget|size|maximum|limit|duration|bytes|time/i.test(k) &&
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
