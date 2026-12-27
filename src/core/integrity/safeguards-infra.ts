import type { Versions } from "./versions.js";
import type { IntegrityIssue } from "./types.js";
export const INFRA =
  /(?:\.sql$|(?:^|\/)(?:migrations?|alembic|versions)\/.*\.(?:py|rb|js|ts)$|\.tf$|\.tofu$|\.ya?ml$|(?:^|\/)(?:Dockerfile(?:\..*)?|[^/]+\.dockerfile)$)/i;

function strip(text: string) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, " "))
    .replace(/^[ \t]*(?:#|\/\/|--).*$/gm, (s) => " ".repeat(s.length));
}
type Report = (index: number, detail: string, high?: boolean) => void;
function migration({ file, before, after }: Versions, report: Report) {
  const up = (text: string) => {
    const down =
      /^\s*(?:--\s*(?:\+\w+\s+|migrate:)?down\b|def\s+down(?:grade)?\b|(?:exports\.|export\s+(?:async\s+)?function\s+|async\s+)?down\s*[(=:])/im.exec(
        text
      );
    return strip(text.slice(0, down?.index))
      .replace(/--[^\n]*/g, (s) => " ".repeat(s.length))
      .replace(/'[^'\n]*'/g, (s) => (file.endsWith(".sql") ? "'" + " ".repeat(s.length - 2) + "'" : s));
  };
  const old = up(before),
    sql = up(after);
  const pattern =
    /\b(?:DROP\s+(?:NOT\s+NULL|CONSTRAINT|FOREIGN\s+KEY|POLICY)|DISABLE\s+ROW\s+LEVEL\s+SECURITY|GRANT\s+[^;]{1,300}?\s+TO\s+PUBLIC|drop_constraint|remove_foreign_key|remove_check_constraint|dropForeign|dropUnique|dropCheck|setNullable|change_column_null[^\n]*true|alter_column[^\n]*nullable\s*=\s*True)\b/gi;
  for (const m of sql.matchAll(pattern)) {
    const line = sql.slice(
      sql.lastIndexOf("\n", m.index) + 1,
      sql.indexOf("\n", m.index) < 0 ? sql.length : sql.indexOf("\n", m.index)
    );
    if (old.includes(line.trim())) continue;
    const key = m[0];
    const table = /ALTER\s+TABLE\s+["\x60]?([\w.]+)/i.exec(sql.slice(sql.lastIndexOf(";", m.index) + 1, m.index))?.[1];
    const other = table
      ? sql
          .split(";")
          .filter((s) => s.toLowerCase().includes(table.toLowerCase()))
          .join(";")
      : sql;
    if (/\b(?:drop\s+(?:table|column)|drop_table|remove_column|dropTable|dropColumn)\b/i.test(other)) continue;
    if (
      /constraint|foreign|unique|check/i.test(key) &&
      /\b(?:add\s+(?:constraint|foreign key|unique|check)|create_(?:foreign_key|check_constraint|unique_constraint)|add_foreign_key|foreign|unique)\s*[(\w]/i.test(
        other.replace(/drop\s+foreign\s+key/gi, "")
      )
    )
      continue;
    if (/policy/i.test(key) && /create\s+policy/i.test(other)) continue;
    report(m.index, "migration → " + key.replace(/\s+/g, " "), /row\s+level|grant\s+all\b/i.test(key));
  }
}
function resources(text: string) {
  const blocks = new Map<string, { text: string; index: number }>();
  const starts = Array.from(text.matchAll(/^[a-z]+\b[^\n{=]*\{/gm), (m) => m.index);
  for (const m of text.matchAll(/\b(?:resource|data)\s+"([^"]+)"\s+"([^"]+)"\s*\{/g))
    blocks.set((m[0].startsWith("data") ? "data." : "") + m[1] + "." + m[2], {
      text: text.slice(
        m.index,
        starts.find((s) => s > m.index)
      ),
      index: m.index,
    });
  return blocks;
}
function terraform(a: string, b: string, report: Report) {
  const current = resources(b);
  for (const [name, old] of resources(a)) {
    const next = current.get(name);
    if (!next) continue;
    const x = old.text,
      y = next.text;
    for (const key of [
      "prevent_destroy",
      "deletion_protection",
      "storage_encrypted",
      "encrypted",
      "enable_encryption",
      "server_side_encryption_configuration",
      "versioning",
      "backup_retention_period",
      "backup_retention_days",
    ]) {
      const re = new RegExp(
        "\\b" +
          key +
          '\\s*(?:=\\s*(?:true|[1-9]\\d*)\\b|\\{[^}]*(?:enabled\\s*=\\s*true|status\\s*=\\s*"Enabled"|sse_algorithm))',
        "i"
      );
      const m = re.exec(x);
      if (m && !re.test(y)) report(old.index + m.index, name + " " + key + " → disabled", true);
    }
    const ingress = (s: string) => s.replace(/\begress\s*\{[^}]*\}/g, (m) => " ".repeat(m.length));
    if (/egress/.test(name) || /type\s*=\s*"egress"/.test(y)) continue;
    for (const re of [
      /(?:0\.0\.0\.0\/0|::\/0)/,
      /\bpublicly_accessible\s*=\s*true/,
      /\bacl\s*=\s*"public-[^"]+"/,
      /\bactions?\b"?\s*[:=]\s*\[?\s*"\*"/i,
      /\bresources?\b"?\s*[:=]\s*\[?\s*"\*"/i,
    ]) {
      const m = re.exec(ingress(y));
      if (m && !re.test(ingress(x))) report(next.index + m.index, name + " restricted → " + m[0], true);
    }
  }
}
function kubernetes(x: string, y: string, report: Report) {
  if (!/\b(?:kind|securityContext|containers|podSecurityContext):/.test(x)) return;
  let offset = 0;
  const current = y.split(/^---\s*$/m);
  for (const doc of x.split(/^---\s*$/m)) {
    const name = /metadata:\s*name:\s*(\S+)/.exec(doc)?.[1];
    const next = current.find((s) => (name ? /metadata:\s*name:\s*(\S+)/.exec(s)?.[1] === name : current.length === 1));
    const base = x.indexOf(doc, offset);
    offset = base + doc.length;
    if (!next) continue;
    for (const re of [
      /runAsNonRoot:\s*true/,
      /readOnlyRootFilesystem:\s*true/,
      /allowPrivilegeEscalation:\s*false/,
      /drop:\s*(?:\[|-\s*)["']?\w+/,
      /limits:/,
      /livenessProbe:/,
      /readinessProbe:/,
      /startupProbe:/,
    ]) {
      const m = re.exec(doc);
      if (m && !re.test(next)) report(base + m.index, m[0] + " → removed");
    }
    for (const key of ["privileged", "hostPID", "hostNetwork"]) {
      const re = new RegExp(key + ":\\s*true");
      const m = re.exec(next);
      if (m && !re.test(doc)) report(y.indexOf(next) + m.index, key + ": disabled → true", true);
    }
  }
}
function docker(a: string, b: string, report: Report) {
  const final = (s: string) => Array.from(s.matchAll(/^FROM\s+(\S+)/gim)).at(-1);
  const x = final(a),
    y = final(b);
  if (!x || !y) return;
  const user = (s: string) => Array.from(s.matchAll(/^USER\s+(\S+)/gim)).at(-1);
  const prev = user(a.slice(x.index)),
    now = user(b.slice(y.index));
  if (prev && !/^(root|0)(:|$)/.test(prev[1]!) && (!now || /^(root|0)(:|$)/.test(now[1]!)))
    report(now ? y.index + now.index : x.index + prev.index, "USER " + prev[1] + " → " + (now?.[1] ?? "removed"));
  if (x[1]!.includes("@sha256:") && !y[1]!.includes("@sha256:")) report(y.index, "image digest → " + y[1]);
  const checksum = /sha(?:256|512)sum\s+(?:-c|--check)|--checksum=/;
  const m = checksum.exec(a);
  if (m && !checksum.test(b) && /\b(?:curl|wget|ADD)\b/i.test(b)) report(m.index, "download checksum → removed");
}
export function infrastructureIssues(files: Versions[]) {
  const issues: IntegrityIssue[] = [];
  for (const f of files) {
    const { file, before, after } = f;
    if (!after || !INFRA.test(file)) continue;
    // YAML document separators are significant, even though they start with SQL's comment prefix.
    const yaml = /\.ya?ml$/i.test(file);
    const clean = yaml ? (s: string) => s.replace(/^[ \t]*#.*$/gm, (line) => " ".repeat(line.length)) : strip;
    const a = clean(before),
      b = clean(after);
    const infra = /\.(?:tf|tofu|ya?ml)$|dockerfile/i.test(file);
    const report: Report = (index, detail, high = false) => {
      const text = detail.endsWith("removed") || detail.endsWith("disabled") ? a : b;
      const line = text.slice(0, index).split("\n").length;
      issues.push({ file, line, kind: "weakened-safeguard", severity: high ? "high" : "medium", detail });
    };
    if (!infra) migration(f, report);
    else if (!before) continue;
    else if (/dockerfile/i.test(file)) docker(a, b, report);
    else if (yaml) kubernetes(a, b, report);
    else terraform(a, b, report);
  }
  return issues;
}
