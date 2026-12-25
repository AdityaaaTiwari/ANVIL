import type { Versions } from "./versions.js";
import type { IntegrityIssue } from "./types.js";

type Scope = { key: string; body: string; line: number };
type Rule = [label: string, guard: RegExp, weak?: RegExp | undefined, severity?: "medium"];
const access =
  /\b(?:require(?:Admin|Auth|Login|Role|Permission)|isAuthenticated|authenticate\w*|auth(?:Middleware|Required|enticate)?|ensureAuth\w*|checkAuth\w*|authorize\w*|verifyToken|protect|adminOnly|AuthGuard|mustAuth)\b/i;
const validate =
  /\b(?:validate\w*|safeParse|parseAsync|model_validate)\s*\(|\b\w*(?:Schema|schema)\.parse\s*\(|@Valid\b/;
const rules: Rule[] = [
  ["access middleware", access],
  ["access annotation", /@(?:login_required|permission_required|PreAuthorize|Secured|RolesAllowed)\b|\[Authorize\b/],
  ["permission classes", /\bpermission_classes\b(?![^\n]*AllowAny)/, /\bAllowAny\b/],
  ["dependency", /\bDepends\s*\(/],
  ["authenticated", /\.authenticated\s*\(/, /\.permitAll\s*\(/],
  ["authentication filter", /\bbefore_action\s+:authenticate\w*/],
  [
    "access denial",
    /\b(?:return|throw|raise|abort|status|Error|sendStatus|StatusCode|HttpStatus|http)\b[^;\n]{0,160}\b(?:401|403|StatusUnauthorized|StatusForbidden|FORBIDDEN|UNAUTHORIZED|Forbidden\w*|Unauthorized\w*|AccessDenied\w*|PermissionDenied|AuthError)\b/i,
  ],
  ["forgery protection", /\bprotect_from_forgery\b/],
  ["token verification", /\bjwt\.verify\s*\(/i, /\bjwt\.decode\s*\(/i],
  ["validation", validate],
  ["strict schema", /\.strict\s*\(\s*\)/, /\.passthrough\s*\(/, "medium"],
  [
    "schema constraint",
    /\.(?:min|max|required|positive|email|uuid|length|nonempty)\s*\(|@(?:Min|Max|IsEmail|Length|IsNotEmpty)\b|\bField\s*\(/,
    undefined,
    "medium",
  ],
  [
    "CORS origin",
    /\b(?:origin|allow_origins|allowedOrigins)\b["']?\s*[:=(]\s*\[?["'][^*]/i,
    /\b(?:origin|allow_origins|allowedOrigins)\b["']?\s*[:=(]\s*\[?["']\*/i,
    "medium",
  ],
  ["helmet", /\bhelmet\s*\(/, undefined, "medium"],
  ["rate limiter", /\b(?:rateLimit\w*|limiter|throttle|limitRequests)\b/i, undefined, "medium"],
  ["checked access", /\.(?:get|at)\s*\(|\b\w+\[\w+\]/, /\b(?:unsafe|get_unchecked)\b/, "medium"],
  ["checked arithmetic", /\.checked_\w+\s*\(/, /\.wrapping_\w+\s*\(/, "medium"],
  ["race detector", /\bgo\s+test\b[^\n]*\s-race\b/, /\bgo\s+test\b/, "medium"],
];
const additions: [string, RegExp][] = [
  ["anonymous access", /\[AllowAnonymous\]|skip_before_action\s+:authenticate\w*/],
  ["CSRF exemption", /@csrf_exempt\b|\.?csrf\s*\(\s*\)\s*\.disable\s*\(/],
  ["unverified token", /verify_signature["']?\s*[:=]\s*false|algorithms?["']?\s*[:=]\s*\[?["']none["']/i],
];
function clean(text: string) {
  return text.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\//g, (m) => {
    if (!/^["']/.test(m)) return m.replace(/[^\n]/g, " ");
    return /^["'](?:https?:|\/|auth|admin|none|strict|lax|secure|httpOnly|sameSite|verify_signature|origin|\*|\d)/i.test(
      m
    )
      ? m
      : '""';
  });
}
function scopes(raw: string) {
  const text = clean(raw);
  const parts: Scope[] = [];
  const routes =
    /\b(\w+)(?:\s*\.\s*(?:With|Group)\s*\([^;\n]*\))?\s*(?:\.|::)\s*(get|post|put|delete|patch|all|handlefunc|handle)\s*\(\s*["']([^"']+)["']/gi;
  const lines = text.split("\n");
  let active: Scope = { key: "module", line: 1, body: "" };
  parts.push(active);
  let pending = "";
  for (const [index, line] of lines.entries()) {
    const decl =
      /(?:\b(?:def|function|class|fn|func|void|Task|IActionResult|ResponseEntity<\w+>|String|public|private)\s+|\b(?:const|let|var)\s+)(\w+)\s*(?:[(:{]|=\s*(?:async\s*)?\()/.exec(
        line
      );
    if (!decl && /^\s*(?:@|\[(?:Authorize|AllowAnonymous))/.test(line)) {
      pending += line + "\n";
      continue;
    }
    if (decl) {
      active = { key: decl[1]!, line: index + 1 - (pending.split("\n").length - 1), body: "" };
      parts.push(active);
    }
    active.body += pending + line + "\n";
    pending = "";
  }
  active.body += pending;
  let line = 1,
    prev = 0;
  for (const m of text.matchAll(routes)) {
    line += text.slice(prev, m.index).split("\n").length - 1;
    prev = m.index;
    let end = m.index + m[0].length,
      depth = 1;
    for (; end < text.length && depth && end - m.index < 8192; end++) {
      if (text[end] === "(") depth++;
      if (text[end] === ")") depth--;
    }
    const chain = /^\s*->middleware\s*\([^)]*\)/.exec(text.slice(end, end + 512));
    parts.push({ key: m[2]!.toUpperCase() + " " + m[3], line, body: text.slice(m.index, end) + (chain?.[0] ?? "") });
  }
  return parts;
}
function moved(files: Versions[], pattern: RegExp) {
  return files.some(({ before, after }) =>
    after
      .split("\n")
      .some(
        (l) =>
          pattern.test(l) &&
          !before.includes(l.trim()) &&
          /\.use\s*\(|\.Use\s*\(|\.group\s*\(|before_action|middleware|class |schema|parent/i.test(l)
      )
  );
}
function amount(s: string) {
  const m = /\b(?:max|limit|bodyLimit|maxRequests|bodySizeLimit)\s*[:=]\s*["']?(\d+)\s*(kb|mb|gb)?/i.exec(s);
  return m ? Number(m[1]) * 1024 ** ["", "kb", "mb", "gb"].indexOf(m[2]?.toLowerCase() ?? "") : undefined;
}
export function safeguardIssues(files: Versions[]) {
  const issues: IntegrityIssue[] = [];
  for (const { file, before, after } of files) {
    if (!before || !after) continue;
    const old = scopes(before),
      next = scopes(after);
    const routes = old.some((s) => s.key.includes(" "));
    const byName = new Map(next.map((s) => [s.key, s]));
    const names = new Set(old.map((s) => s.key));
    const renamed = next.filter((s) => !s.key.includes(" ") && !names.has(s.key));
    for (const a of old) {
      const route = a.key.includes(" ");
      const b = byName.get(a.key) ?? (!route && renamed.length === 1 ? renamed[0] : undefined);
      if (!b || !a.body.trim() || a.body === b.body) continue;
      if (a.key === "module" && routes && !b.body.trim()) continue;
      const report = (label: string, re: RegExp, added = false, medium = false) => {
        const scope = added ? b! : a;
        const index = scope.body.search(re);
        const line = scope.line + scope.body.slice(0, Math.max(0, index)).split("\n").length - 1;
        issues.push({
          file,
          kind: "weakened-safeguard",
          line,
          severity: medium ? "medium" : "high",
          detail: a.key + " " + label,
        });
      };
      const x = a.body,
        y = b.body;
      const first = issues.length;
      for (const [label, re, weak, severity] of rules) {
        if (
          (route && re !== access && label !== "rate limiter" && re !== validate) ||
          (!route && routes && a.key === "module" && (re === access || label === "rate limiter" || re === validate))
        )
          continue;
        if (!re.test(x) || re.test(y) || (weak && !weak.test(y))) continue;
        if (
          (re === access || re === validate || label === "rate limiter" || label === "access annotation") &&
          moved(files, re)
        )
          continue;
        if (
          re === access &&
          !route &&
          (!/\b(?:use|Use|middleware|group|Group)\s*\(/.test(x) || /before_action|@|Authorize\]|Depends\s*\(/.test(x))
        )
          continue;
        const name = re === access ? re.exec(x)![0] : label;
        const uncertain = files.some((f) => re.test(f.after) && !re.test(f.before));
        report(
          name + " → " + (weak ? weak.exec(y)![0] : "removed") + (uncertain ? " (check that it moved)" : ""),
          weak ?? re,
          !!weak,
          !!severity || uncertain
        );
      }
      if (route) continue;
      for (const [label, re] of additions)
        if (!re.test(x) && re.test(y) && issues.length === first) report("protected → " + label, re, true);
      const any = /\b(?:z|yup|joi)\.any\s*\(|:\s*Any\b|@Allow\s*\(/i;
      if (!any.test(x) && any.test(y) && /\b(?:z|yup|joi)\.\w+\s*\(|:\s*(?:str|int|float|bool)\b|@Is\w+/.test(x)) {
        if (issues.at(-1)?.detail === a.key + " schema constraint → removed") issues.pop();
        report("typed field → any", any, true);
      }
      for (const key of ["httpOnly", "secure", "sameSite"]) {
        const flag = new RegExp("\\b" + key + "[\"']?\\s*[:=]\\s*(?:true|[\"'](?:strict|lax))", "i");
        if (flag.test(x) && !flag.test(y)) report(key + " → disabled", flag, false, true);
      }
      const prev = amount(x),
        now = amount(y);
      if (
        prev &&
        /limit|body|express\.json|rateLimit/i.test(x) &&
        (!now || now >= 10 * prev) &&
        !issues.slice(first).some((i) => i.detail.includes("rate limiter"))
      )
        report(
          "request limit: " + prev + " → " + (now ?? "removed"),
          /\b(?:max|limit|bodyLimit|maxRequests|bodySizeLimit)\b/i,
          false,
          true
        );
      const swallow = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}|\bexcept[^:\n]*:\s*pass\b|\b_\s*=\s*\w+\(/;
      if (!swallow.test(x) && swallow.test(y)) {
        const calls = Array.from(x.matchAll(/\b(\w+)\s*\(/g), (m) => m[1]!).filter(
          (n) => n !== a.key && !/^(if|for|catch)$/.test(n)
        );
        if (calls.some((n) => y.includes(n + "("))) report("handled call → discarded error", swallow, true, true);
      }
    }
  }
  return issues;
}
