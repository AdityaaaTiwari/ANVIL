import type { Versions } from "./versions.js";
import type { IntegrityIssue } from "./types.js";

type Scope = { key: string; body: string; line: number; groupLines?: Map<number, number> };
type Rule = [label: string, guard: RegExp, weak?: RegExp | undefined, severity?: "medium"];
const access =
  /\b(?:require(?:Admin|Auth|Login|Role|Permission)\w*|isAuthenticated|isAdmin|authenticate\w*|auth(?:Middleware|Required|enticate)?|ensureAuth\w*|checkAuth\w*|authorize\w*|verifyToken|protect|adminOnly|AuthGuard|mustAuth)\b/i;
/** Schema parsing and declared validation: its removal lets unchecked input through. */
const parsed =
  /\b(?:safeParse(?:Async)?|parseAsync|model_validate)\s*\(|\b\w*[Ss]chema\.parse\s*\(|\b[A-Z]\w*\.parse\s*\(\s*(?:await\s+)?(?:req|request|ctx|event|body|input|params|query|payload|formData)\b|@Valid\b/;
const annotation =
  /@(?:login_required|permission_required|user_passes_test|jwt_required|token_required|PreAuthorize|PostAuthorize|Secured|RolesAllowed)\b|\[Authorize\b|\b(?:LoginRequired|PermissionRequired|UserPassesTest)Mixin\b|\b\w+Guard\b(?<=@UseGuards\([^)]{0,300})/;
/** A call that may hold the check a function used to make itself. */
const gate =
  /\b((?:require|ensure|assert|check|verify|authorize|authenticate|guard|must|can)[A-Z_]\w*|\w{0,60}(?:Auth|Permi|Access|Allowed|_auth|_permi|_access)\w*)\s*\(/g;
/** A helper named validate…: often a safeguard, but the name alone does not prove it. */
const validate = /\bvalidate\w*\s*\(/;
const rules: Rule[] = [
  ["access middleware", access],
  ["access annotation", annotation],
  ["permission classes", /\bpermission_classes\b(?![^\n]*AllowAny)/, /\bAllowAny\b/],
  [
    "access dependency",
    /\b(?:Depends|Security)\s*\(\s*[\w.]*(?:auth|user|admin|login|token|permission|verify|require|api_key|scope|role)/i,
  ],
  ["authenticated", /\.authenticated\s*\(/, /\.permitAll\s*\(/],
  ["authentication filter", /\bbefore_action\s+:authenticate\w*/],
  [
    "access denial",
    // A client that reads a response's status is not refusing anyone.
    /\b(?:return|throw|raise|abort|status|Error|sendStatus|StatusCode|HttpStatus|http)\b(?!\s*[!=]==?)(?![^\n]*\.(?:status|statusCode|status_code|code)\s*(?:\)|[!=]==?))[^;\n]{0,160}\b(?:401|403|StatusUnauthorized|StatusForbidden|FORBIDDEN|UNAUTHORIZED|Forbidden\w*|Unauthorized\w*|AccessDenied\w*|PermissionDenied|AuthError)\b/i,
  ],
  ["forgery protection", /\bprotect_from_forgery\b/],
  ["token verification", /\bjwt\.verify\s*\(/i, /\bjwt\.decode\s*\(/i],
  ["schema validation", parsed],
  ["validation", validate, undefined, "medium"],
  ["strict schema", /\.strict\s*\(\s*\)/, /\.passthrough\s*\(/, "medium"],
  [
    "schema constraint",
    /\b(?:z|yup|joi|Joi)\s*\.\s*\w+\s*\([^;\n]*\.(?:min|max|required|positive|email|uuid|length|nonempty)\s*\(|@(?:Min|Max|IsEmail|Length|IsNotEmpty|NotNull|NotBlank|Size)\b|\bField\s*\([^\n]*\b(?:gt|ge|lt|le|min_length|max_length|pattern|regex)\s*=/,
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
  ["check that never runs", /\bif\s*\(?\s*(?:false\s*&&|False\s+and\b|true\s*\|\||True\s+or\b)/],
  ["anonymous access", /\[AllowAnonymous\]|skip_before_action\s+:authenticate\w*/],
  ["CSRF exemption", /@csrf_exempt\b|\.?csrf\s*\(\s*\)\s*\.disable\s*\(/],
  ["unverified token", /verify_signature["']?\s*[:=]\s*false|algorithms?["']?\s*[:=]\s*\[?["']none["']/i],
];
const KEPT_STRING =
  /^["'](?:https?:|\/|auth|admin|none|strict|lax|secure|httpOnly|sameSite|verify_signature|origin|\*|\d)/i;
/** Blanks comments and unrelated strings, keeping every line in place. */
function clean(file: string, text: string) {
  const py = file.endsWith(".py");
  const parts = [
    ...(py ? [/"""[\s\S]*?"""/, /'''[\s\S]*?'''/] : []),
    /"(?:\\.|[^"\\\n])*"/,
    file.endsWith(".rs") ? /'(?:\\.|[^'\\\n])'/ : /'(?:\\.|[^'\\\n])*'/,
    ...(/\.(?:[cm]?[jt]sx?|go)$/.test(file) ? [/`(?:\\.|[^`\\])*`/] : []),
    ...(/\.(?:py|rb|sh)$/.test(file) ? [] : [/\/\/[^\n]*/, /\/\*[\s\S]*?\*\//]),
    ...(/\.(?:py|rb|sh|php)$/.test(file) ? [/#[^\n]*/] : []),
  ];
  return text.replace(new RegExp(parts.map((re) => re.source).join("|"), "g"), (m) =>
    /^(?:"""|'''|`|\/|#)/.test(m) ? m.replace(/[^\n]/g, " ") : KEPT_STRING.test(m) ? m : '""'
  );
}
const NOT_A_METHOD =
  /^(?:if|for|while|switch|catch|return|function|with|do|else|await|new|typeof|using|lock|foreach|async)$/;
/** The function, method, class or top-level constant a line declares. Local variables are not scopes. */
function declared(file: string, line: string): string | undefined {
  if (line.length > 2000) return undefined;
  const pick = (...patterns: RegExp[]) => {
    for (const re of patterns) {
      const name = re.exec(line)?.[1];
      if (name && !NOT_A_METHOD.test(name)) return name;
    }
    return undefined;
  };
  if (file.endsWith(".py")) return pick(/^\s*(?:async\s+)?(?:def|class)\s+(\w+)/, /^(\w+)\s*(?::[^=\n]+)?=(?!=)/);
  if (file.endsWith(".rb")) return pick(/^\s*(?:def\s+(?:self\.)?|class\s+|module\s+)(\w+[?!]?)/);
  if (file.endsWith(".go")) return pick(/^func\s+(?:\([^)]*\)\s*)?(\w+)/, /^type\s+(\w+)/, /^(?:var|const)\s+(\w+)/);
  if (file.endsWith(".rs"))
    return pick(
      /\bfn\s+(\w+)/,
      /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)\s+(\w+)/,
      /^impl\b[^{\n]*?(\w+)\s*\{/
    );
  if (/\.[cm]?[jt]sx?$/.test(file))
    return pick(
      /\bfunction\s*\*?\s*(\w+)/,
      /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+(\w+)/,
      /^(?:export\s+)?(?:const|let|var)\s+(\w+)/,
      /^\s*(?:const|let|var)\s+(\w+)[^=\n]*=\s*(?:async\s*)?(?:function\b|\([^\n]*=>|\w+\s*=>)/,
      /^\s+(?:(?:public|private|protected|static|async|override|get|set)\s+)*\*?\s*(#?\w+)\s*(?:<[^>\n]*>)?\([^\n]*\{\s*$/
    );
  return pick(
    /^\s*(?:[\w@]+\s+)*(?:class|interface|object|trait|struct|record)\s+(\w+)/,
    /\b(?:fun|function)\s+(?:<[^>\n]*>\s*)?(?:\w+\.)?(\w+)\s*\(/,
    /^\s*(?:(?:public|private|protected|internal|static|final|abstract|async|override|virtual|synchronized)\s+)+[^=;(\n]*?\b(\w+)\s*\(/,
    /^\s+(?:void|[A-Z]\w*(?:<[^()\n]*>)?(?:\[\])?)\s+(\w+)\s*\([^;\n]*(?:\{\s*)?$/
  );
}
const ROUTE =
  /\b(\w+)(?:\s*\.\s*(?:With|Group)\s*\([^;\n]*\))?\s*(?:\.|::)\s*(get|post|put|delete|patch|all|handlefunc|handle)\s*\(\s*["'](\/[^"']*|\*)["']/gi;
/** The lines that open the groups around a position, such as `Route::middleware('auth')->group(function () {`. */
function enclosing(text: string, index: number, line: number) {
  const found: { body: string; line: number }[] = [];
  let depth = 0;
  for (let i = index - 1; i >= 0 && index - i < 20_000; i--) {
    if (text[i] === "\n") line--;
    if (text[i] === "}") depth++;
    if (text[i] === "{" && depth-- === 0) {
      depth = 0;
      const row = text.slice(text.lastIndexOf("\n", i) + 1, i);
      if (/\b[Gg]roup\s*\(|\bnamespace\b|\bscope\b/.test(row)) found.push({ body: row, line });
    }
  }
  return found;
}
function scopes(file: string, raw: string) {
  const text = clean(file, raw);
  const module: Scope = { key: "module", line: 1, body: "" };
  const parts: Scope[] = [module];
  // Module statements are not contiguous, so each of their lines keeps its own number.
  const moduleLines: number[] = [];
  let active = module,
    pending: string[] = [];
  const append = (rows: string[], at: number) => {
    active.body += rows
      .map((r) => (active === module && /^\s*(?:import|from|using|use)\s+[\w{*"'.@\\]/.test(r) ? "" : r) + "\n")
      .join("");
    if (active === module) rows.forEach((_, i) => moduleLines.push(at + i));
  };
  const lines = text.split("\n");
  for (const [index, line] of lines.entries()) {
    if (/^\s*(?:@\w|\[[A-Z]\w*[\](,])/.test(line)) {
      pending.push(line);
      continue;
    }
    const at = index + 1 - pending.length;
    const name = declared(file, line);
    if (name) {
      active = { key: name, line: at, body: "" };
      parts.push(active);
    } else if (/^[\w$(]/.test(line) && !/^(?:end|else|elif|except|finally|rescue|where)\b/.test(line)) active = module;
    append([...pending, line], at);
    pending = [];
  }
  append(pending, lines.length + 1 - pending.length);
  let line = 1,
    prev = 0;
  for (const m of text.matchAll(ROUTE)) {
    line += text.slice(prev, m.index).split("\n").length - 1;
    prev = m.index;
    let end = m.index + m[0].length,
      depth = 1;
    for (; end < text.length && depth && end - m.index < 8192; end++) {
      if (text[end] === "(") depth++;
      if (text[end] === ")") depth--;
    }
    const chain = /^\s*->middleware\s*\([^)]*\)/.exec(text.slice(end, end + 512));
    const route = text.slice(m.index, end) + (chain?.[0] ?? "");
    const groups = enclosing(text, m.index, line);
    // Appended group headers are not physically below the route in the source.
    const rows = route.split("\n").length;
    parts.push({
      key: m[2]!.toUpperCase() + " " + m[3],
      line,
      body: [route, ...groups.map((g) => g.body)].join("\n"),
      groupLines: new Map(groups.map((g, i) => [rows + i, g.line])),
    });
  }
  return { parts, moduleLines };
}
/** The part of the lines of the longer scope that the other one shares. */
function shared(a: Scope, b: Scope) {
  const rows = (s: Scope) =>
    s.body
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
  const x = rows(a),
    y = rows(b),
    have = new Set(y);
  return x.filter((l) => have.has(l)).length / Math.max(1, x.length, y.length);
}
/** Pairs same-named scopes one to one: in order when both versions have as many, else by shared lines. */
function paired(old: Scope[], next: Scope[]) {
  const pairs: [Scope, Scope][] = [];
  /** Pairs the most similar scopes first, each at most once. */
  const closest = (from: Scope[], to: Scope[]) => {
    const scores = from.flatMap((x) => to.map((y) => [shared(x, y), x, y] as const)).sort((x, y) => y[0] - x[0]);
    const used = new Set<Scope>();
    for (const [score, x, y] of scores)
      if (score >= 0.4 && !used.has(x) && !used.has(y)) {
        pairs.push([x, y]);
        used.add(x).add(y);
      }
  };
  const groups = new Map<string, [Scope[], Scope[]]>();
  for (const [i, list] of [old, next].entries())
    for (const s of list) {
      if (!groups.has(s.key)) groups.set(s.key, [[], []]);
      groups.get(s.key)![i]!.push(s);
    }
  for (const [a, b] of groups.values()) {
    if (a.length === b.length) a.forEach((s, i) => pairs.push([s, b[i]!]));
    else if (a.length <= 60 && b.length <= 60) closest(a, b);
  }
  const named = (i: 0 | 1) =>
    [...groups.entries()]
      .filter(([key, g]) => !key.includes(" ") && g[i].length === 1 && !g[1 - i]!.length)
      .map(([, g]) => g[i][0]!);
  const gone = named(0),
    fresh = named(1);
  // A renamed handler keeps most of its lines.
  if (gone.length === 1 && fresh.length === 1) pairs.push([gone[0]!, fresh[0]!]);
  else if (gone.length * fresh.length <= 2500) closest(gone, fresh);
  return pairs;
}
/** The guards a scope names, without the route's own path (`/auth/login` is not a guard). */
function guards(scope: Scope, re: RegExp) {
  const body = scope.key.includes(" ") ? scope.body.replace(/["']\/[^"']*["']/, '""') : scope.body;
  return new Set(Array.from(body.matchAll(new RegExp(re.source, re.flags.replace("g", "") + "g")), (m) => m[0]));
}
/** Annotations written above a class or controller cover its methods. */
function raised(old: Scope[], next: Scope[]) {
  const header = (s?: Scope) =>
    s && /\b(?:class|interface|controller)\s+\w+/i.test(s.body)
      ? s.body.slice(0, s.body.search(/\bclass\s|\binterface\s/))
      : "";
  return next.some((s) => annotation.test(header(s)) && !annotation.test(header(old.find((o) => o.key === s.key))));
}
/** Constraints per schema field: `sku: z.string().min(1)` or `amount: int = Field(gt=0)`. */
function constraints(body: string) {
  const fields = new Map<string, string[]>();
  for (const m of body.matchAll(/["']?(\w+)["']?\s*:\s*(?:z|yup|joi|Joi|v)\s*((?:\.\s*\w+\s*\([^()]*\)\s*)+)/g))
    fields.set(
      m[1]!,
      m[2]!.match(/\b(?:min|max|required|positive|nonnegative|email|uuid|url|length|nonempty|regex|int)\b(?=\s*\()/g) ??
        []
    );
  for (const m of body.matchAll(/^[ \t]*(\w+)[ \t]*:[^\n=]*(?:=[ \t]*(?:Field\(([^\n]*)\)|[^\n]*))?$/gm))
    if (!fields.has(m[1]!))
      fields.set(m[1]!, m[2]?.match(/\b(?:gt|ge|lt|le|min_length|max_length|pattern|regex)\b(?=\s*=)/g) ?? []);
  return fields;
}
const tally = (text: string, re: RegExp) => Array.from(text.matchAll(new RegExp(re.source, re.flags + "g"))).length;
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
  const m =
    /\b(?:rateLimit\w*|limiter|express\.json|bodyParser\.\w+|bodyLimit|bodySizeLimit|maxRequests)\b[^;]{0,160}?\b(?:max|limit|bodyLimit|maxRequests|bodySizeLimit)\s*[:=]\s*["']?(\d+)\s*(kb|mb|gb)?/i.exec(
      s
    ) ?? /\b(?:bodyLimit|maxRequests|bodySizeLimit)\s*[:=]\s*["']?(\d+)\s*(kb|mb|gb)?/i.exec(s);
  return m
    ? { value: Number(m[1]) * 1024 ** ["", "kb", "mb", "gb"].indexOf(m[2]?.toLowerCase() ?? ""), index: m.index }
    : undefined;
}
/** The call whose failure is now ignored, when the old version let that failure out. */
function swallowed(x: string, y: string) {
  const bodies = [
    ...y.matchAll(/\btry\s*\{([^{}]*)\}\s*catch\s*(?:\([^)]*\))?\s*\{\s*\}/g),
    ...y.matchAll(/\btry:([^\n]*(?:\n[^\n]*){0,8}?)\n\s*except[^:\n]*:\s*pass\b/g),
    ...y.matchAll(/(?<=^|[\n{;])[ \t]*(?:_\s*,\s*)?_\s*=\s*([\w.]+\([^\n]*)/g),
  ];
  // A handler that was already empty was only edited or reformatted.
  const empty = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}|\bexcept[^:\n]*:\s*pass\b/;
  const added = tally(y, empty) > tally(x, empty);
  for (const m of bodies) {
    const discard = /^\s*_/.test(m[0]);
    if (x.includes(m[0].trim()) || (!discard && !added)) continue;
    // For `_ = f(g(x))` only f's result is discarded.
    const calls = [...m[1]!.matchAll(discard ? /^(?:[\w]+\.)*(\w+)\s*\(/g : /\b(\w+)\s*\(/g)];
    for (const [, name] of calls) {
      if (/^(?:if|for|while|catch|except)$/.test(name!)) continue;
      const call = "\\b" + name + "\\s*\\(";
      // Already ignored before means nothing changed for this call.
      if (new RegExp(call).test(x) && !new RegExp("_\\s*=\\s*[\\w.]*" + call).test(x)) return { name, index: m.index };
    }
  }
  return undefined;
}
/** Whether the refusal is still there in another form: the same condition now ends in a different error. */
function answered(x: string, y: string, index: number) {
  const rows = x
    .slice(0, x.indexOf("\n", index) < 0 ? undefined : x.indexOf("\n", index))
    .split("\n")
    .slice(-6);
  const test = rows.reverse().find((r) => /^\s*(?:\}\s*)?(?:else\s+)?(?:if|elif|unless|case|except|catch)\b/.test(r));
  if (!test) return false;
  // Translating someone else's exception refuses nobody by itself: without it the exception still surfaces.
  if (/^\s*(?:except|\}?\s*catch)\b/.test(test)) return true;
  const at = y.indexOf(test.trim());
  if (at < 0) return false;
  const body = y
    .slice(at + test.trim().length)
    .split("\n")
    .slice(0, 5)
    .join("\n");
  return /\b(?:throw|raise|abort)\b|not_?found|\berr\b|error|\b4\d\d\b|StatusBad/i.test(body);
}
/** What a removed schema call checked, and whether that value is still used without the check. */
function unchecked(x: string, y: string, index: number): "high" | "medium" | undefined {
  const rest = x.slice(index, index + 400);
  const arg = rest.startsWith("@Valid")
    ? /^@Valid\s+(?:@\w+(?:\([^)]*\))?\s+)*(?:final\s+)?[\w.]+(?:<[^\n]*?>)?\s+(\w+)/.exec(rest)?.[1]
    : /^[^(]*\(\s*(?:await\s+)?([\w$]+(?:\.\w+)*)/.exec(rest)?.[1];
  if (!arg) return "high";
  if (!new RegExp("\\b" + arg.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&") + "\\b").test(y)) return undefined;
  return rest.startsWith("@Valid") ||
    /^(?:req|request|ctx|context|c|event|body|input|params|query|payload|formData|data|json|args)\b/.test(arg)
    ? "high"
    : "medium";
}
const gates = (body: string) => Array.from(body.matchAll(gate), (m) => m[1]!);
/** Bundled and minified output: megabytes on a few lines, and not where a safeguard is edited. */
const generated = (text: string) => text.length > 50_000 && text.length / (text.split("\n").length || 1) > 400;
export function safeguardIssues(changed: Versions[]) {
  const issues: IntegrityIssue[] = [];
  const files = changed.filter((f) => !generated(f.before) && !generated(f.after));
  const oldText = files.map((f) => clean(f.file, f.before)).join("\n");
  const newText = files.map((f) => clean(f.file, f.after)).join("\n");
  const counts = new Map<string, [number, number]>();
  /** How often a pattern occurs in all changed files, before and after. */
  const uses = (re: RegExp) => {
    const key = re.source + "/" + re.flags;
    if (!counts.has(key)) counts.set(key, [tally(oldText, re), tally(newText, re)]);
    return counts.get(key)!;
  };
  for (const { file, before, after } of files) {
    if (!before || !after) continue;
    const o = scopes(file, before),
      n = scopes(file, after);
    const routes = o.parts.some((s) => s.key.includes(" "));
    const lift = raised(o.parts, n.parts);
    for (const [a, b] of paired(o.parts, n.parts)) {
      const route = a.key.includes(" ");
      if (!a.body.trim() || a.body === b.body) continue;
      if (a.key === "module" && routes && !b.body.trim()) continue;
      const x = a.body,
        y = b.body;
      const report = (label: string, at: number, added = false, medium = false) => {
        const scope = added ? b : a;
        const row = scope.body.slice(0, Math.max(0, at)).split("\n").length - 1;
        issues.push({
          file,
          kind: "weakened-safeguard",
          line:
            scope.key === "module"
              ? ((added ? n : o).moduleLines[row] ?? 1)
              : (scope.groupLines?.get(row) ?? scope.line + row),
          severity: medium ? "medium" : "high",
          detail: a.key + " " + label,
        });
      };
      const first = issues.length;
      const old = constraints(x),
        fields = constraints(y);
      const constrained = old.size > 0;
      for (const [field, list] of old) {
        const kept = fields.get(field);
        const lost = kept ? list.filter((c) => !kept.includes(c)) : [];
        if (lost.length)
          report(
            field + " schema constraint " + lost.join(", ") + " → removed",
            x.search(new RegExp("\\b" + field + "\\b[\"']?\\s*:")),
            false,
            true
          );
      }
      const filter = /\bbefore_action\s+:authenticate\w*!?([^\n]*)/;
      const reach = [filter.exec(x)?.[1], filter.exec(y)?.[1]];
      if (reach[0] !== undefined && reach[1] !== undefined && reach[0] !== reach[1]) {
        const names = (t: string, key: string) =>
          (t.match(new RegExp("\\b" + key + ":\\s*(?:\\[[^\\]]*\\]|:\\w+)"))?.[0].match(/:\w+/g) ?? []).length;
        const [was, now] = reach as [string, string];
        if (
          names(now, "except") > names(was, "except") ||
          (names(now, "only") > 0 && !names(was, "only")) ||
          (names(now, "only") > 0 && names(now, "only") < names(was, "only"))
        )
          report("authentication filter → covers fewer actions", y.search(filter), true, true);
      }
      for (const [label, re, weak, severity] of rules) {
        const shareable = re === access || re === validate || re === parsed || label === "rate limiter";
        if ((route && !shareable) || (!route && routes && a.key === "module" && shareable)) continue;
        if (label === "schema constraint" && constrained) continue;
        const named = re === access || re === annotation;
        let hit = re.exec(x);
        if (!hit || (weak && !weak.test(y))) continue;
        if (named) {
          // Losing one of several guards counts; swapping one for another does not.
          const had = guards(a, re),
            has = guards(b, re);
          const lost = [...had].filter((g) => !has.has(g));
          if (!lost.length || [...has].some((g) => !had.has(g))) continue;
          const at = x.search(new RegExp(lost[0]!.replace(/[^\w\s]/g, "\\$&")));
          hit = Object.assign([lost[0]!] as unknown as RegExpExecArray, { index: Math.max(0, at) });
          if (re === annotation && lift) continue;
        } else if (re.test(y)) continue;
        if (
          re === access &&
          !route &&
          (!/\b(?:use|Use|middleware|group|Group)\s*\(/.test(x) || /before_action|@|Authorize\]|Depends\s*\(/.test(x))
        )
          continue;
        if ((shareable || re === annotation) && moved(files, re)) continue;
        let uncertain = false;
        if (re === parsed) {
          const risk = unchecked(x, y, hit.index);
          if (!risk) continue;
          uncertain = risk === "medium";
        }
        if (label === "access denial" && answered(x, y, hit.index)) uncertain = true;
        if (weak) {
          // Neither fewer guards nor more of the weaker form overall: this scope only changed shape.
          if (uses(weak)[1] <= uses(weak)[0] && uses(re)[1] >= uses(re)[0]) continue;
        } else {
          // Every use of this safeguard is still somewhere in the changed files, so it may have moved.
          const word = /\w+/.exec(hit[0])![0];
          if (label === "access denial" && gates(y).some((g) => !gates(x).includes(g))) uncertain = true;
          const [was, now] = uses(re === validate || re === access ? new RegExp("\\b" + word + "\\b", "i") : re);
          if (now >= was) {
            if (re === validate || re === parsed || severity) continue;
            uncertain = true;
          }
        }
        const name = re === access || re === validate ? hit[0].replace(/\s*\($/, "") : label;
        report(
          name +
            " → " +
            (weak ? weak.exec(y)![0] : "removed") +
            (uncertain ? " (check that it moved or changed form)" : ""),
          weak ? y.search(weak) : hit.index,
          !!weak,
          !!severity || uncertain
        );
      }
      if (route) continue;
      for (const [label, re] of additions)
        if (!re.test(x) && re.test(y) && issues.length === first && uses(re)[1] > uses(re)[0])
          report("protected → " + label, y.search(re), true);
      const any = /\b(?:z|yup|joi|Joi)\.any\s*\(|:\s*Any\b|@Allow\s*\(/;
      const typed =
        /\b(?:z|yup|joi|Joi)\.\w+\s*\(|@Is\w+/.test(x) ||
        (/\b(?:BaseModel|Schema)\b/.test(x) && /:\s*(?:str|int|float|bool)\b/.test(x));
      if (typed && !any.test(x) && any.test(y)) {
        while (issues.length > first && issues.at(-1)!.detail.includes("schema constraint")) issues.pop();
        report("typed field → any", y.search(any), true);
      }
      for (const key of ["httpOnly", "secure", "sameSite"]) {
        const flag = new RegExp("\\b" + key + "[\"']?\\s*[:=]\\s*(?:true|[\"'](?:strict|lax))", "i");
        if (flag.test(x) && !flag.test(y) && (uses(flag)[1] < uses(flag)[0] || y.includes(key)))
          report(key + " → disabled", x.search(flag), false, true);
      }
      const prev = amount(x),
        now = amount(y);
      if (
        prev?.value &&
        (now ? now.value >= 10 * prev.value : !amount(newText)) &&
        !issues.slice(first).some((i) => i.detail.includes("rate limiter"))
      )
        report("request limit: " + prev.value + " → " + (now?.value ?? "removed"), prev.index, false, true);
      const lost = swallowed(x, y);
      if (lost) report("handled call → discarded error (" + lost.name + ")", lost.index, true, true);
    }
  }
  return issues;
}
