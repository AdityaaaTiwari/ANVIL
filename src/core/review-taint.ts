/**
 * Bounded request flow for code review. Cleaners are explicit: conversions to a
 * number (parseInt, Number, int, float, Long.parseLong, strconv.ParseInt, int.Parse,
 * intval and the like), UUID.fromString, shlex.quote and escapeshellarg. These are conventions for this heuristic, not proof of safety.
 * No code is executed. Summaries and bindings live for one review only.
 */
import type { InlineSuppressionRecord, ReviewFinding } from "./code-review.js";
import { boundary, sinksFor, statement } from "./review-dataflow.js";
import { fixedHost, requestRules, requestSinks } from "./review-request.js";
import { blankQuotedStrings, isCommentLine, RUBY_FRAGMENT } from "./review-rules.js";
const fragment = new RegExp(String.raw`${RUBY_FRAGMENT}(?:\s*\(|(?=\s))`, "g");

interface Input {
  file: string;
  extension: string;
  source: string;
  lines: string[];
  insideStrings: Set<number>;
  insideComments: Set<number>;
  suppression(id: string, line: number): InlineSuppressionRecord | undefined;
}
interface Framework {
  extensions: string[];
  expression?: RegExp;
  parameter?: RegExp;
  route?: RegExp;
}
const jvm = [".java", ".kt", ".kts"];
const frameworks: Framework[] = [
  { extensions: jvm, parameter: /@(?:RequestParam|PathVariable|RequestBody|RequestHeader|CookieValue)\b/ },
  { extensions: jvm, parameter: /@(?:QueryParam|PathParam|FormParam)\b/ },
  // Spring binds plain String parameters of a handler method from the request.
  { extensions: jvm, route: /@(?:Get|Post|Put|Patch|Delete|Request)Mapping\b/ },
  {
    extensions: [".cs"],
    parameter: /\[(?:FromQuery|FromBody|FromRoute|FromForm)\b/,
    expression: /\bRequest\.(?:Query|Form)\s*\[/,
  },
  { extensions: jvm, expression: /\b(?:request|req|q)\.(?:getParameter|getHeader|getInputStream)\s*\(/ },
  { extensions: [".js"], expression: /\b(?:req|request)\.(?:query|body|params|headers|cookies)\b/ },
  // Koa
  { extensions: [".js"], expression: /\bctx\.(?:query|params|headers|cookies\.get|request\.(?:body|query|headers))\b/ },
  // Hono
  {
    extensions: [".js"],
    expression: /\b(?:c|ctx|context)\.req\.(?:param|query|queries|header|json|text|parseBody)\s*\(/,
  },
  { extensions: [".py"], expression: /\brequest\.(?:args|form|values|json|get_json|data|get_data|body)\b/ },
  { extensions: [".py"], expression: /\brequest\.(?:GET|POST|files|FILES|cookies|COOKIES|headers|META)\b/ },
  { extensions: [".py"], route: /@(?:app|router)\.(?:get|post|patch|delete|put|options|head|api_route)\s*\(/ },
  {
    extensions: [".go"],
    expression: /\br\.(?:URL\.Query\(\)\.Get|FormValue|PostFormValue|Header\.Get|PathValue)\s*\(/,
  },
  {
    extensions: [".go"],
    expression: /\bc\.(?:Query|Param|PostForm|DefaultQuery|DefaultPostForm|GetHeader|Cookie|QueryParam|FormValue)\s*\(/,
  },
  { extensions: [".php"], expression: /\$_(?:GET|POST|REQUEST|COOKIE)\b/ },
  // Laravel
  { extensions: [".php"], expression: /\$request->(?:input|query|get|post|all|header|cookie|route|string)\s*\(/ },
  {
    extensions: [".php"],
    expression: /(?<![\w>:$\\])request\((?:\s*(?:$|["'])|\)->(?:input|query|get|post|all|header|cookie)\s*\()/,
  },
  { extensions: [".php"], expression: /\bRequest::(?:input|query|get|post|all|header|cookie)\s*\(/ },
  { extensions: [".rb"], expression: /(?<![.:\w@])params\b/ },
];
const cleaner =
  /^(?:(?:Number\.)?parse(?:Int|Float)|Number|int|float|Integer\.parseInt|Long\.parseLong|(?:Double|Float)\.parse(?:Double|Float)|strconv\.(?:Atoi|Parse(?:Int|Uint|Float|Bool))|(?:int|long|double|decimal|Guid)\.Parse|Convert\.To(?:Int\d+|Double|Decimal)|intval|floatval|UUID\.fromString|shlex\.quote|escapeshellarg)$/;
/** A project's own helper that makes text safe to show as HTML. It does not make it safe for SQL or a shell. */
const ESCAPES = /^(?:(?:html_?)?escape(?:_?html)?|htmlspecialchars|htmlentities|sanitize(?:_?html))$/i;
/** `const root = "https://a.example"`: a server without a path. */
const BARE_HOST = /(?<![\w$.])([\w$.]+)\s*=\s*(["'\x60])https?:\/\/[^/?#"'\x60\s]*\2/g;
const family = (ext: string) => (/^\.[cm]?[jt]sx?$/.test(ext) ? ".js" : ext);
interface Origin {
  file: string;
  line: number;
  name: string;
  /** Which part a destructuring took, so that a test of one part says nothing about another. */
  field?: string;
}
interface Flow {
  fixedHost?: boolean;
  confined?: boolean;
  /** A test of the value came first, and the code stopped when it failed. */
  checked?: boolean;
  /** All query or path values together, such as `req.query`. Drivers take text, so this object is not a statement. */
  whole?: boolean;
  /** Passed through an HTML escape helper. */
  escaped?: boolean;
  from: Origin | number;
  via: string[];
  /** The component carrying this origin, absent on ordinary scalar values. */
  component?: string | undefined;
  /** A projection on an unresolved formal parameter, applied at the call site. */
  read?: string;
}
interface Endpoint {
  input: Input;
  line: number;
  /** The call that hands the value to the file holding the sink: the place to fix. */
  call?: { input: Input; line: number; text: string };
  id: string;
  flow: Flow;
}
interface Summary {
  returns: Flow[];
  sinks: Endpoint[];
}
interface Fn {
  input: Input;
  name: string;
  params: string[];
  sources: Map<number, Origin>;
  start: number;
  end: number;
  inline: string;
  rules: Framework[];
  switches: Set<string>;
  owner?: string;
  required?: number;
}
const key = (name: string, n: number) => name + "/" + n;

// Commas in nested calls, generic types and string literals do not affect arity.
function split(text: string, separator = ",", types = false) {
  const masked = blankQuotedStrings(text).replace(/\x60[^\x60]*\x60/g, (m) => " ".repeat(m.length));
  let depth = 0,
    start = 0;
  const parts: string[] = [];
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i]!;
    if ("([{".includes(ch) || (types && ch === "<")) depth++;
    else if (")]}".includes(ch) || (types && ch === ">")) depth = Math.max(0, depth - 1);
    else if (!depth && ch === separator) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (text.slice(start).trim()) parts.push(text.slice(start).trim());
  return parts;
}

function close(text: string, open: number) {
  let depth = 1;
  for (let i = open + 1; i < text.length; i++) {
    if (text[i] === "(") depth++;
    if (text[i] === ")" && !--depth) return i;
  }
  return -1;
}

function header(text: string, ext: string) {
  if (ext === ".rb") {
    const scope = /^\s*scope\s+:(\w+)\s*,\s*(?:->\s*\(([^)]*)\)\s*\{|lambda\s*\{\s*\|([^|]*)\|)\s*(.*)\}\s*$/.exec(
      text
    );
    if (scope) return { name: scope[1]!, args: split(scope[2] ?? scope[3]!), inline: scope[4]! };
  }
  const ruby = ext === ".rb" && /^\s*def\s+(\w+)\s*$/.exec(text);
  if (ruby) return { name: ruby[1]!, args: [], inline: "" };
  const plain = text.trim().replace(/^(?:@\w+(?:\([^)]*\))?\s+)+/, "");
  // `new Reader(new Stream(x))) {` continues a `try (` above. It does not declare anything.
  if (/^(?:new|return|await|yield)\s/.test(plain)) return;
  const arrow = /^(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?\(/.exec(plain);
  const signature =
    arrow ??
    /^(?:(?:export|default|public|private|internal|protected|static|async|final|override|suspend|open)\s+)*(?:(?:def|fun|function|func(?:\s*\([^)]*\))?)\s+|[\w.<>,?\[\]]+\s+)?(\w+)\s*\(/.exec(
      plain
    );
  if (
    !signature ||
    /^(?:if|for|foreach|return|switch|while|catch|new|except|throw|try|using|lock|synchronized|with|elif|else|when|do|fixed|checked|unchecked)$/.test(
      signature[1]!
    )
  )
    return;
  const open = signature[0].length - 1;
  const end = close(blankQuotedStrings(plain), open);
  if (end < 0) return;
  const tail = plain.slice(end + 1).trim();
  const expression =
    ext === ".cs"
      ? /^=>\s*(.+)/.exec(tail)
      : (ext === ".kt" || ext === ".kts") && /\bfun\s/.test(plain)
        ? /^(?::[^=]+)?=\s*(.+)/.exec(tail)
        : null;
  if (expression)
    return {
      name: signature[1]!,
      args: split(plain.slice(open + 1, end), ",", true),
      inline: "return " + expression[1],
      expression: true,
    };
  if (
    arrow
      ? !tail.startsWith("=>")
      : !boundary.test(plain) && !/^func\s/.test(plain) && !/^(?::[^{}]+|throws\s+[\w., ]+)?\s*\{/.test(tail)
  )
    return;
  if (
    !arrow &&
    ![".py", ".rb", ".kt", ".kts"].includes(ext) &&
    !tail.includes("{") &&
    !/^(?:public|private|protected|internal)\s/.test(plain)
  )
    return;
  const inline = arrow
    ? tail.slice(2).trim()
    : tail.includes("{")
      ? tail.slice(tail.indexOf("{"))
      : tail.replace(/^.*?:/, "");
  return {
    name: signature[1]!,
    args: split(plain.slice(open + 1, end), ",", true),
    inline: arrow && !inline.startsWith("{") ? "return " + inline : inline.replace(/^\{/, "").trim(),
  };
}

function indexFile(input: Input, rules: Framework[]) {
  const { lines, extension: ext, file } = input;
  const make = (name: string, start: number, switches: Set<string>): Fn => ({
    input,
    name,
    start,
    end: lines.length,
    inline: "",
    params: [],
    sources: new Map(),
    rules,
    switches,
  });
  let switches = new Set<string>();
  let current = make("<module>", -1, switches);
  const functions = [current];
  let route = false;
  let owner = "";
  let indent = 0;
  const js = family(ext) === ".js";
  let singleLine = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    // In JS only potential signatures and scope endings affect this index.
    // Instructions still use every line when the function is analyzed.
    if (js && !singleLine && !raw.includes("}") && !raw.includes("(")) continue;
    if (input.insideComments.has(i) || input.insideStrings.has(i) || isCommentLine(ext, raw)) continue;
    // A definition ends on a matching dedent/closing line. Do not carry local
    // variables into the next method or into a following top-level statement.
    if (
      current.name !== "<module>" &&
      raw.trim() &&
      (singleLine ||
        (raw.search(/\S/) <= indent && (ext === ".py" || (ext === ".rb" ? /^\s*end\b/ : /^\s*}/).test(raw))))
    ) {
      current.end = i;
      current = make("<module>", i - 1, switches);
      functions.push(current);
    }
    if (raw.includes("class ") && /\bclass\s+\w+/.test(raw)) switches = new Set();
    if (ext === ".rb" && /^\s*class\s+/.test(raw)) owner = raw.trim().split(/\s+/)[1]!;
    if (jvm.includes(ext)) {
      const field = /\b(\w+)\s*=[^=;"]*(?:"[^"]*"[^=;"]*)*?"(?:-c|\/c)"/.exec(raw);
      if (field) switches.add(field[1]!);
    }
    if ((ext === ".py" || jvm.includes(ext)) && rules.some((r) => r.route?.test(raw))) {
      route = true;
      continue;
    }
    if ((!raw.includes("(") && !(ext === ".rb" && /^\s*(?:def|scope)\s/.test(raw))) || !/^\s*[@\w]/.test(raw)) continue;
    if (js && !raw.includes("{") && !raw.includes("=>") && !raw.includes("function") && !raw.trimEnd().endsWith("("))
      continue;
    let signature = raw;
    let last = i;
    if (
      raw.includes("(") &&
      !raw.includes(")") &&
      /(?:def|func|fun|function|public|private|protected|void|static)\s/.test(raw)
    ) {
      while (
        last + 1 < lines.length &&
        last - i < 14 &&
        close(blankQuotedStrings(signature), signature.indexOf("(")) < 0
      )
        signature += " " + lines[++last]!.trim();
    }
    const h = header(signature, ext);
    if (!h) continue;
    current.end = i;
    current = make(h.name, last, switches);
    current.inline = h.inline;
    indent = raw.search(/\S/);
    singleLine = !!h.expression || h.inline.endsWith("}") || (signature.includes("=>") && !signature.includes("{"));
    if (ext === ".rb") {
      current.owner = owner;
      current.required = h.args.filter((arg) => !arg.includes("=")).length;
      singleLine = /^\s*scope\s/.test(raw);
    }
    functions.push(current);
    current.params = h.args.map((arg, n) => {
      const clean = arg
        .replace(/@\w+(?:\([^)]*\))?|\[[^\]]+\]/g, "")
        .split(/[:=]/)[0]!
        .trim();
      // Splitting on whitespace always gives at least one element, even for an empty name.
      const words = clean.split(/\s+/);
      const name = words[ext === ".go" ? 0 : words.length - 1]!;
      const routed = route && (ext === ".py" || /^(?:final\s+)?String\s+\w+$/.test(clean));
      if (routed || rules.some((r) => r.parameter?.test(arg))) {
        let row = i;
        while (row < last && !lines[row]!.includes(name)) row++;
        current.sources.set(n, { file, line: row + 1, name });
      }
      return name;
    });
    route = false;
    i = last;
  }
  return functions;
}

// Keep expressions in interpolated strings but discard plain quoted text.
function visible(text: string, ext: string) {
  return text.replace(
    /(?:\x60(?:\\.|[^\x60\\])*\x60|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g,
    (s: string, index: number) => {
      const prefix = text[index - 1];
      const interpolate =
        s.startsWith("\x60") ||
        (ext === ".py" && prefix === "f") ||
        (ext === ".cs" && prefix === "$") ||
        (s.startsWith('"') && [".kt", ".kts", ".rb", ".php"].includes(ext));
      if (!interpolate) return " ".repeat(s.length);
      // Every value stays at its own place, so an offset means the same in both texts.
      let shown = "";
      for (const m of s.matchAll(/(?<!\\)(?:[$#]?\{([^{}]*)\}|\$(\w+))/g)) {
        const text = m[1] ?? (ext === ".php" ? "$" : "") + m[2];
        const at = m.index + m[0].indexOf(m[1] ?? m[2]!, 1) - (m[1] === undefined && ext === ".php" ? 1 : 0);
        shown += " ".repeat(at - shown.length) + text;
      }
      return shown.padEnd(s.length);
    }
  );
}

// A missing definition cannot identify an accessor. Ambiguous names are
// deliberately merged, as are ordinary Kotlin constructor arguments.
function recordTypes(files: Input[], ext: string) {
  const types = new Map<string, string[]>();
  if (![".java", ".cs", ".kt", ".kts", ".py"].includes(ext)) return types;
  const kotlin = ext === ".kt" || ext === ".kts";
  for (const input of files) {
    const { lines } = input;
    for (let i = 0; i < lines.length; i++) {
      const row = lines[i]!;
      if (input.insideComments.has(i) || input.insideStrings.has(i) || isCommentLine(ext, row)) continue;
      if (ext === ".py") {
        const cls = /^\s*class\s+(\w+)\s*(?:\(([^)]*)\))?\s*:/.exec(row);
        if (
          !cls ||
          (!/\bNamedTuple\b/.test(cls[2] ?? "") && !/^\s*@(?:dataclasses\.)?dataclass\b/.test(lines[i - 1] ?? ""))
        )
          continue;
        const fields: string[] = [];
        let indent: number | undefined;
        for (let j = i + 1; j < lines.length; j++) {
          const next = lines[j]!;
          if (!next.trim() || next.trimStart().startsWith("#")) continue;
          const depth = next.search(/\S/);
          if (depth <= row.search(/\S/)) break;
          indent ??= depth;
          const field = /^\s*(\w+)\s*:/.exec(next);
          if (depth === indent && field) fields.push(field[1]!);
        }
        types.set(cls[1]!, types.has(cls[1]!) ? [] : fields);
        continue;
      }
      const match = (
        kotlin ? /\b(data\s+)?class\s+(\w+)\s*\(/ : /\b(record)\s+(?:(?:class|struct)\s+)?(\w+)\s*\(/
      ).exec(row);
      if (!match || !blankQuotedStrings(row)[match.index]?.trim()) continue;
      const name = match[2]!;
      const signature = lines.slice(i, i + 15).join(" ");
      const open = match.index + match[0].length - 1;
      const end = close(blankQuotedStrings(signature), open);
      if (end < 0) continue;
      const fields = split(signature.slice(open + 1, end), ",", true).map((arg) =>
        kotlin ? (/\b(?:val|var)\s+(\w+)/.exec(arg)?.[1] ?? "") : (/(\w+)\s*$/.exec(arg.split("=")[0]!)?.[1] ?? "")
      );
      types.set(name, match[1] && !types.has(name) ? fields : []);
    }
  }
  return types;
}

function dedup(flows: Flow[]) {
  const found = new Map<string, Flow>();
  for (const flow of flows) {
    if (flow.via.length > 8) continue;
    const k = [
      typeof flow.from === "number" ? String(flow.from) : flow.from.file + ":" + flow.from.line,
      flow.component,
      flow.read,
      flow.fixedHost,
      flow.escaped,
      flow.whole,
      flow.confined,
      flow.checked,
    ].join(":");
    const old = found.get(k);
    if (!old || old.via.length > flow.via.length) found.set(k, flow);
  }
  return [...found.values()];
}

function instructions(fn: Fn) {
  const { input, start, end, inline } = fn;
  const { lines, extension: ext } = input;
  const output: { text: string; line: number; sinkLine: number }[] = [];
  const sql = sinksFor(ext).sql;
  for (let i = Math.max(0, start); i < end; i++) {
    const raw = i === start ? inline : lines[i]!;
    if (!raw.trim() || input.insideStrings.has(i) || input.insideComments.has(i) || isCommentLine(ext, raw)) continue;

    let text = raw.trim();
    const line = i + 1;
    let sinkLine = line;
    if (i !== start && (/[(=,+\\]$/.test(text) || text.lastIndexOf("(") > text.lastIndexOf(")"))) {
      const joined = statement(lines, i, ext, sql);
      if (joined.end <= end) {
        text = joined.text;
        sinkLine = joined.sinkLine ?? line;
        i = joined.end - 1;
      }
    }
    // `https://${host}` holds no comment.
    const mask = blankQuotedStrings(text).replace(/\x60(?:\\.|[^\x60\\])*\x60/g, (part) => " ".repeat(part.length));
    const comment = mask.search(ext === ".py" || ext === ".rb" ? /#/ : /\/\/|\/\*/);
    if (comment >= 0) text = text.slice(0, comment);
    for (const part of split(text, ";")) if (part) output.push({ text: part, line, sinkLine });
  }
  return output;
}

// Index signatures before following any calls. Materialize parameter-to-return
// and parameter-to-sink summaries on demand, keyed by remaining call depth.
// A numeric origin is a formal parameter until a caller substitutes its argument.
function summaries(functions: Fn[], reported: Set<string>, types: Map<string, string[]>) {
  const components = new Set([...types.values()].flat());
  function project(values: Flow[], field?: string): Flow[] {
    if (!field || !components.has(field)) return values;
    const selected: Flow[] = [];
    for (const flow of values) {
      if (flow.component) {
        if (flow.component === field) selected.push({ ...flow, component: undefined });
      } else if (typeof flow.from === "number") selected.push({ ...flow, read: field });
      else selected.push(flow);
    }
    return selected;
  }
  const index = new Map<string, Fn[]>();
  for (const fn of functions) {
    for (let count = fn.required ?? fn.params.length; count <= fn.params.length; count++) {
      const id = key(fn.name, count);
      const group = index.get(id) ?? [];
      group.push(fn);
      index.set(id, group);
    }
  }
  function resolve(fn: Fn, callee: string, count: number) {
    const parts = callee.split(".");
    const name = parts.at(-1)!;
    const group = index.get(key(name, count));
    if (!group) return;
    if (fn.input.extension === ".rb") return group.length === 1 ? group[0] : undefined;
    const receiver = parts.length > 1 ? parts.at(-2)!.replace(/^this$/, "") : "";
    const local = group.filter((other) => other.input === fn.input);
    if (!receiver || receiver === "self") {
      if (local.length) return local.length === 1 ? local[0] : undefined;
    }
    if (group.length === 1) return group[0];
    if (receiver === "super") {
      const parent = /\bclass\s+\w+(?:<[^{]*>)?\s+(?:extends|:)\s+([A-Z]\w*)/.exec(fn.input.source)?.[1];
      const base = parent ? group.filter((o) => new RegExp("\\bclass\\s+" + parent + "\\b").test(o.input.source)) : [];
      return base.length === 1 ? base[0] : undefined;
    }
    // A typed receiver (`private final OrderService service;`) picks the one class it names.
    if (!receiver || !/^[a-z_]\w*$/.test(receiver)) return;
    const declared = new RegExp("\\b([A-Z]\\w*)(?:<[^<>;]*>)?\\s+" + receiver + "\\s*[;=,)]").exec(
      fn.input.source
    )?.[1];
    if (!declared) return;
    const owner = new RegExp("\\b(?:class|object|record)\\s+" + declared + "\\b");
    const typed = group.filter((other) => owner.test(other.input.source));
    return typed.length === 1 ? typed[0] : undefined;
  }
  // The row of a multi-line statement that holds the call itself.
  function locate(input: Input, line: number, needle: string | RegExp) {
    for (let row = line; row < Math.min(line + 15, input.lines.length + 1); row++) {
      const text = input.lines[row - 1]!;
      if (typeof needle === "string" ? text.includes(needle) : needle.test(text)) return row;
    }
    return line;
  }
  const cache = new Map<Fn, Map<number, Summary>>();
  const active = new Set<Fn>();
  function summarize(fn: Fn, remaining: number): Summary {
    const result: Summary = { returns: [], sinks: [] };
    if (active.has(fn)) return result;
    const saved = cache.get(fn)?.get(remaining);
    if (saved) return saved;
    active.add(fn);
    const { input, name } = fn;
    const { file, extension: ext } = input;
    const patterns = sinksFor(ext);
    const vars = new Map<string, Flow[]>();
    fn.params.forEach((p, i) => vars.set(p, [{ from: fn.sources.get(i) ?? i, via: [name] }]));
    const js = family(ext) === ".js";
    const body = instructions(fn);
    const sinks = requestSinks[family(ext)];
    let plain = false;
    let guard = "";
    /** Expressions such as `req.params.name` that were tested before use. */
    const tested = new Set<string>();
    let testing: string[] = [];
    for (const instruction of body) {
      const { text, line, sinkLine } = instruction;
      const emit = (id: string, values: Flow[], at?: number) => {
        const row = at ?? (id === "ANVIL-R007" ? sinkLine : line);
        const request = requestRules.some((rule) => rule.id === id);
        for (const flow of values) if (!(request && flow.checked)) result.sinks.push({ input, line: row, flow, id });
      };
      /**
       * A request value chooses the server only at the start of an address or inside its host name. After a complete
       * host (`https://a.example/…`), after a first part that does not come from the request, or in a text that itself
       * starts with `/`, `?` or `#`, it cannot.
       */
      function keepsHost(expr: string, level: number): boolean {
        if (fixedHost.test(expr) || /^f?["'\x60](?:[?#&=]|\/(?!\/))/.test(expr)) return true;
        const first =
          /^\x60\$\{([^{}]*)\}(?=[^:.]|$)|^f["']\{([^{}]*)\}(?=[^:.]|$)|^"#\{([^{}]*)\}(?=[^:.]|$)|^([\w.]+)\s*\+(?!\+)/.exec(
            expr
          );
        const base = first && (first[1] ?? first[2] ?? first[3] ?? first[4]);
        if (!base || first[0].length + 1 >= expr.length) return false;
        const from = value(base, level + 1);
        if (from.length) return from.every((flow) => flow.fixedHost || flow.checked);
        // `https://a.example` + `.evil.example` is another host, so what follows a bare host must start a path.
        const bare = Array.from(input.source.matchAll(BARE_HOST)).some((match) => match[1] === base);
        const rest = expr.slice(first[0].length);
        // `${root}${id ? `/x/${id}` : ""}` and `root + (id ? "/x/" + id : "")`
        const path = /^["'\x60\s+]*[/?#]|^[^?]{0,80}\?\s*(?:(?:""|''|\x60\x60)\s*:\s*)?["'\x60][/?#]/;
        return !bare || path.test(rest);
      }
      function value(expr: string, level = 0): Flow[] {
        if (level > 12 || !expr) return [];
        // In `x == null ? null : escape(x)` the first `x` is only looked at.
        expr = expr.replace(/^\s*\$?[\w.]+\s*[!=]==?\s*(?:null|undefined)\s*\?(?![?.])/, "");
        while (/^\s*\(/.test(expr) && close(blankQuotedStrings(expr), expr.indexOf("(")) === expr.trimEnd().length - 1)
          expr = expr.trimEnd().slice(expr.indexOf("(") + 1, -1);
        // In `https://${shop}.example/${page}` only `shop` is part of the server's name.
        const address = level < 12 && !keepsHost(expr.trim(), level) ? hostPart(expr.trim()) : undefined;
        if (address)
          return dedup([
            ...value(address[0], level + 1),
            ...value(address[1], level + 1).map((flow) => ({ ...flow, fixedHost: true })),
          ]);
        // `a ? b : c` gives `b` or `c`. The text of `a` does not reach the result.
        const choice = js || ext === ".php" ? branches(expr) : undefined;
        if (choice) return dedup(choice.flatMap((part) => value(part, level + 1)));
        const code = visible(expr, ext);
        const flows: Flow[] = [];
        const calls =
          /\br\.URL\.Query\(\)\.Get\s*\(|(?:\$request|\brequest\(\))->\w+\s*\(|\bRequest::\w+\s*\(|[$\w]+(?:\.[$\w]+)*\s*\(/g;
        let pos = 0;
        /** `icons[name]` gives what is stored under the name: the request picks an entry, not the text. */
        const picksEntry = (part: string, at: number) => {
          let depth = 0;
          for (let i = at - 1; i >= 0; i--) {
            if (part[i] === "]") depth++;
            else if (part[i] === "[" && depth-- === 0) return /[\w$)\]]\s*$/.test(part.slice(0, i));
          }
          return false;
        };
        /** Neither an entry's key, a number nor the first letter of a name can be a path or a host. */
        const harmless = (part: string, base: number, at: number, length: number) =>
          picksEntry(code, base + at) ||
          /^(?:\s*\[[^\]]*\]|\.(?:first|to_s|strip))*(?:\.(?:to_i|to_f)\b|\[0\]\.(?:up|down|to)?(?:case|upper|lower|UpperCase|LowerCase)\b)/.test(
            part.slice(at + length)
          );
        function direct(part: string, base: number) {
          // A parameter named `params` is whatever the caller passes, not the Rails request.
          const own = ext === ".rb" && fn.params.includes("params");
          for (const rule of own ? [] : fn.rules) {
            const source = rule.expression?.exec(part);
            if (source) {
              const label = source[0].replace(/[([]$/, "").trim();
              const whole = part.slice(source.index);
              const checked = [...tested].some(
                (text) => whole.startsWith(text) && !/^[\w$.[]/.test(whole.slice(text.length))
              );
              flows.push({
                from: { file, line, name: label },
                via: [name],
                ...(checked || harmless(part, base, source.index, source[0].length) ? { checked: true } : {}),
                ...(js &&
                /\.(?:query|params|headers|cookies)$/.test(label) &&
                !/^\s*(?:\?\.|[.[])/.test(whole.slice(source[0].length))
                  ? { whole: true }
                  : {}),
              });
            }
          }
          for (const token of part.matchAll(/(?<![\w$.])\$?[a-zA-Z_]\w*/g)) {
            const binding = vars.get(token[0]);
            const entry = harmless(part, base, token.index!, token[0].length);
            if (!binding && ext === ".rb" && remaining > 0 && part[token.index! - 1] !== ":") {
              const methods = index
                .get(key(token[0], 0))
                ?.filter((other) => other.input === input && other.owner === fn.owner);
              if (methods?.length === 1) {
                for (const flow of summarize(methods[0]!, remaining - 1).returns) {
                  if (typeof flow.from !== "number") flows.push({ ...flow, via: [name, ...flow.via] });
                }
              }
            }
            if (binding) {
              const accessor = /^\.(\w+)/.exec(part.slice(token.index! + token[0].length))?.[1];
              const after = part.slice(token.index! + token[0].length);
              const read = /^\s*(?:\?\.|[.[])/.test(after) ? binding.map(({ whole: _, ...flow }) => flow) : binding;
              flows.push(...project(entry ? read.map((f) => ({ ...f, checked: true })) : read, accessor));
            }
          }
        }
        for (let call = calls.exec(code); call; call = calls.exec(code)) {
          const open = calls.lastIndex - 1;
          const end = close(code, open);
          if (end < 0) continue;
          direct(code.slice(pos, call.index), pos);
          pos = calls.lastIndex = end + 1;
          const callee = call[0].slice(0, -1).trim();
          if (cleaner.test(callee)) continue;
          const method = callee.split(".").at(-1)!;
          const parts = split(expr.slice(open + 1, end));
          const accessor = types.size ? /^\.(\w+)/.exec(code.slice(end + 1))?.[1] : undefined;
          const fields = types.get(method);
          if (fields) {
            parts.forEach((part, i) => {
              const keyword = /^(\w+)\s*(?:=(?!=)|:)\s*/.exec(part);
              const component = keyword?.[1] ?? fields[i];
              for (const flow of value(part.slice(keyword?.[0].length ?? 0), level + 1))
                flows.push(
                  ...project(
                    [{ ...flow, component: fields.includes(component ?? "") ? component : undefined }],
                    accessor
                  )
                );
            });
            continue;
          }
          // `request.args.get(…)` reads the request, also where the file has a function named `get`.
          const reads = fn.rules.some((rule) => rule.expression?.test(call![0]));
          const target = remaining > 0 && !reads ? resolve(fn, callee, parts.length) : undefined;
          if (target) {
            const args = parts.map((p) =>
              value(p, level + 1).map((flow) => (ESCAPES.test(method) ? { ...flow, escaped: true } : flow))
            );
            const summary = summarize(target, remaining - 1);
            function substitute(flow: Flow) {
              if (typeof flow.from !== "number") return [flow];
              return dedup(
                project(args[flow.from] ?? [], flow.read).map((a) => ({
                  ...a,
                  ...(flow.fixedHost ? { fixedHost: true } : {}),
                  ...(flow.confined ? { confined: true } : {}),
                  ...(flow.checked ? { checked: true } : {}),
                  ...(flow.escaped ? { escaped: true } : {}),
                  via: [...a.via, ...flow.via],
                  component: flow.component ?? a.component,
                }))
              );
            }
            for (const sink of summary.sinks) {
              if (typeof sink.flow.from !== "number") continue;
              const call =
                sink.call ??
                (target.input !== input
                  ? (() => {
                      const row = locate(input, line, method + "(");
                      return { input, line: row, text: input.lines[row - 1]!.trim() };
                    })()
                  : undefined);
              for (const flow of substitute(sink.flow)) {
                // What the caller already settled holds inside the helper too.
                if (sink.id === "ANVIL-R015" && flow.fixedHost) continue;
                if (sink.id === "ANVIL-R014" && flow.confined) continue;
                if (sink.id === "ANVIL-R016" && flow.escaped) continue;
                if (flow.checked && requestRules.some((rule) => rule.id === sink.id)) continue;
                result.sinks.push({ ...sink, flow, ...(call ? { call } : {}) });
              }
            }
            for (const flow of summary.returns) flows.push(...project(substitute(flow), accessor));
          } else {
            direct(code.slice(call.index, open + 1), call.index);
            if (
              /^(?:format|Sprintf|sprintf|join|Join|concat|str|String|toString|trim|get|Get)$/.test(method) ||
              /^(?:(?:\w+\.)*b64decode|new\s+(?:\w+\.)*(?:File|ByteArrayInputStream|FileInputStream|BufferedInputStream)|File|ByteArrayInputStream|FileInputStream|BufferedInputStream|(?:\w+(?:\(\))?\.)*(?:getDecoder\(\)\.)?decode|Path\.Combine|path\.(?:resolve|normalize)|(?:os\.path\.)?(?:abspath|realpath|normpath)|Path|(?:\w+\.)*Paths?\.(?:of|get|GetFullPath)|URI\.create|new\s+URI|URL|ur[il]\.parse|URI\.parse)$/i.test(
                callee
              )
            ) {
              // `map.get(key)` gives what is stored under the key, or the default that follows it.
              const stored = /^get$/i.test(method) && !/\bPaths\.get$/.test(callee);
              // `objects.get(key=x)` is a database lookup: its named arguments choose a row.
              // `new URL(path, base)` normally keeps the base, so a value there is not reported.
              if (callee === "URL" && parts.length > 1) continue;
              const row = (part: string) => stored && /^(?!default\b)\w+\s*=(?!=)/.test(part);
              for (const part of (stored ? parts.slice(1) : parts).filter((part) => !row(part)))
                flows.push(...value(part, level + 1));
            } else {
              // The result is unknown, but a call inside the arguments still runs. Only the request rules
              // look there: for SQL and shells this found nothing real on the projects we measured.
              const before = result.sinks.length;
              for (const part of parts) if (part.includes("(")) value(part, level + 1);
              const inside = result.sinks.splice(before);
              result.sinks.push(...inside.filter((sink) => requestRules.some((rule) => rule.id === sink.id)));
            }
          }
        }
        direct(code.slice(pos), pos);
        const unique = dedup(flows);
        const settled = level < 12 && keepsHost(expr.trim(), level);
        return settled ? unique.map((f) => ({ ...f, fixedHost: true })) : unique;
      }
      const mask = blankQuotedStrings(text);
      // Only inspect the destination argument. Request values in headers, file
      // contents or request bodies do not control the location.
      const type =
        /\.(?:type|set|header|contentType|setHeader|setContentType)\(\s*(?:["']content-type["']\s*,\s*)?["']([^"']+)["']/i.exec(
          text
        );
      if (ext === ".php" && /^header\s*\(/i.test(mask)) {
        const mime = /^header\s*\(\s*["']Content-Type:\s*([^"']+)/i.exec(text);
        if (mime) plain = /^(?:text\/plain|application\/json)\b/i.test(mime[1]!);
      }
      if (type && /^(?:text\/|application\/|plain$|html$|json$)/i.test(type[1]!))
        plain = /^(?:text\/plain|plain|application\/json|json)\b/i.test(type[1]!);
      const typed = /["']content-type["']\s*:\s*["']([^"']+)["']/i.exec(text);
      if (typed && /\bwriteHead\s*\(/.test(mask)) plain = /^(?:text\/plain|application\/json)\b/i.test(typed[1]!);
      const stops = /\b(?:return|throw|raise|abort|exit|die|halt|next)\b/.test(mask);
      const test = rejected(text);
      if (test.length) testing = test;
      if (testing.length && stops) {
        for (const name of testing) tested.add(name);
        // Texts that were built from the value before the test hold a tested value too.
        const known = testing.flatMap((name) => vars.get(name) ?? []).map((flow) => JSON.stringify(flow.from));
        for (const [local, flows] of vars)
          vars.set(
            local,
            flows.map((flow) => (known.includes(JSON.stringify(flow.from)) ? { ...flow, checked: true } : flow))
          );
        testing = [];
      } else if (!test.length && mask.trim() !== "{") testing = [];
      const check = /\bif\s*\(?\s*(?:!|not\s+)(\$?\w+)\.(?:startsWith|startswith|is_relative_to)\s*\(\s*\w+/.exec(mask);
      if (check) guard = check[1]!;
      if (guard && /\b(?:return|throw|raise|abort)\b/.test(mask)) {
        const paths = vars.get(guard);
        if (paths)
          vars.set(
            guard,
            paths.map((f) => ({ ...f, confined: true }))
          );
        guard = "";
      } else if (!check && mask.trim() !== "{") guard = "";
      const insideCheck = /^\s*if\s*\(\s*(\w+)\.startsWith\(\s*\w+\s*\+\s*path\.sep\s*\)\s*\)\s*\{?/.exec(mask);
      const path = (arg: string, offset = 0) => {
        if (ext === ".rb" && UPLOADED.test(arg)) return;
        if (insideCheck?.[1] === arg && !mask.slice(0, offset).includes("}")) return;
        emit(
          "ANVIL-R014",
          value(arg).filter((f) => !f.confined)
        );
      };
      if (ext === ".rb") {
        // Ruby calls need no brackets: `send_file name, disposition: "attachment"`.
        const bare = /\b(?:send_file|File\.(?:read|open|binread|write)|IO\.read)\s(?!\s*[=(])/.exec(mask);
        if (bare) path(split(text.slice(bare.index + bare[0].length))[0] ?? "");
      }
      if (jvm.includes(ext)) {
        // The target comes second.
        const copy = /\b(?:FileCopyUtils|Files|IOUtils|FileUtils)\.(?:copy|copyInputStreamToFile)\s*\(/.exec(mask);
        if (copy) {
          const open = copy.index + copy[0].length - 1;
          path(split(text.slice(open + 1, close(mask, open)))[1] ?? "");
        }
      }
      if (ext === ".go") {
        const send = /\bhttp\.ServeFile\s*\(/.exec(mask);
        if (send) {
          const open = send.index + send[0].length - 1;
          path(split(text.slice(open + 1, close(mask, open)))[2] ?? "");
        }
      }
      if (ext === ".py") {
        const file = /\bPath\s*\(/.exec(mask);
        if (file) {
          const open = file.index + file[0].length - 1;
          const end = close(mask, open);
          if (end >= 0 && /^\s*\.(?:open|read_text|write_text|read_bytes|write_bytes)\s*\(/.test(mask.slice(end + 1)))
            path(text.slice(open + 1, end));
        }
      }
      const html = (arg: string) => {
        if (!plain && !/["'](?:text\/plain|application\/json)\b/i.test(text) && !/^\s*[\[{]/.test(arg))
          emit(
            "ANVIL-R016",
            value(arg).filter((f) => !f.escaped)
          );
      };
      for (const kind of ["path", "url", "html", "loader"] as const) {
        const pattern = sinks?.[kind];
        if (!pattern) continue;
        for (const match of mask.matchAll(pattern)) {
          const open = match.index! + match[0].length - 1;
          const end = close(mask, open);
          const args = split(text.slice(open + 1, end < 0 ? undefined : end));
          // A callback can keep the call open for many lines. What comes before it is complete.
          if (end < 0 && args.length < 2) continue;
          const first = args[0] ?? "";
          // `sendFile(name, root)` and `sendFile(name, { root })` refuse a name that leaves the root.
          const rooted =
            /\bsendFile\s*\($/.test(match[0]) &&
            args[1] !== undefined &&
            !/^(?:\(|function\b|async\b)|=>/.test(args[1]) &&
            (!args[1].startsWith("{") || /\broot\b/.test(args[1]));
          if (kind === "path" && !rooted) path(first, match.index);
          if (kind === "url") {
            const destination = first.startsWith("{")
              ? (/(?:^|[,{])\s*["']?(?:host(?:name)?|url)["']?\s*:\s*([^,}]+)/.exec(first)?.[1] ?? "")
              : first;
            emit(
              "ANVIL-R015",
              value(destination).filter((f) => !f.fixedHost)
            );
          }
          if (kind === "html") html(first);
          if (
            kind === "loader" &&
            !(
              ext === ".py" && args.slice(1).some((a) => /^(?:Loader\s*=\s*)?(?:yaml\.)?C?(?:Safe|Base)Loader$/.test(a))
            )
          )
            emit("ANVIL-R017", value(first));
        }
      }
      if (ext === ".php") {
        const include = /\b(?:require|include)(?:_once)?\s(?!\s*\()/.exec(mask);
        if (include) path(text.slice(include.index + include[0].length));
        const echo = /\b(?:echo|print)\b/.exec(mask);
        if (echo) html(text.slice(echo.index + echo[0].length));
      }
      if (ext === ".py" && /^return\s+/.test(text) && /<\w/.test(text)) html(text.slice(7));
      function argument(pattern: RegExp) {
        const match = pattern.exec(text);
        if (!match || !mask[match.index]?.trim()) return "";
        const from = match.index + match[0].length;
        // `query("users").find({ id })`: only what stands inside the call reaches the driver.
        const end = match[0].endsWith("(") ? close(mask, from - 1) : -1;
        const written = split(text.slice(from, end < 0 ? undefined : end))[0] ?? "";
        return end < 0 ? written.replace(/\)\s*[;}]*$/, "") : written;
      }
      const sqlMatch = patterns.sql.exec(text);
      // `super.execute(…)` and `this.execute(…)` call the class's own method, not a driver.
      const ownMethod =
        sqlMatch &&
        /(?:\b(?:super|this)\s*\.?|\b(?:c|ctx|context)\.req|\b(?:helpers?|utils?|validate|sanitize)|(?:\$request|\brequest\(\)|\bRequest)(?:->|::)?|\w*(?:[fF]etch|[hH]ttp|axios|\bgot))\s*$/.test(
          text.slice(0, sqlMatch.index)
        );
      const written = ownMethod ? "" : argument(patterns.sql);
      // An object describes a query. Its values are not part of a statement, except for `{ sql: … }` and `{ text: … }`.
      // `db.query("users").findOne(…)` and `db.query(model).update(…)` name a model. A driver's result has no such methods.
      const after = sqlMatch ? close(mask, sqlMatch.index + sqlMatch[0].length - 1) : -1;
      const model =
        js &&
        after > 0 &&
        /^\s*\.(?!then\b|catch\b|finally\b|on\b|stream\b|promise\b)\w+\s*\(/.test(text.slice(after + 1));
      const sql = model || (js && /^\{(?!.*\b(?:sql|text)\s*:)/.test(written)) ? "" : written;
      if (ext === ".rb") {
        // Isolate each first argument, including chained calls inside a scope.
        for (const match of mask.matchAll(fragment)) {
          const start = match.index! + match[0].length;
          const end = match[0].endsWith("(") ? close(mask, start - 1) : -1;
          const arg = split(text.slice(start, end < 0 ? undefined : end))[0] ?? "";
          if (/^"[^"]*#\{/.test(arg) || /^@?\w+(?:\[[^\]]+\])?$/.test(arg)) emit("ANVIL-R007", value(arg));
        }
      }
      if (sql && !(ext === ".rb" && /^\.(?:where|having|order|group|joins)\b/.test(sqlMatch![0])))
        emit(
          "ANVIL-R007",
          value(sql).filter((flow) => !flow.whole)
        );
      const shell = argument(patterns.shell);
      if (shell && !shell.trimStart().startsWith("[")) emit(js ? "ANVIL-R002" : "ANVIL-R008", value(shell));
      if (jvm.includes(ext)) {
        const builder = /\bnew\s+ProcessBuilder\s*\(/.exec(mask);
        if (builder) {
          const open = builder.index + builder[0].length - 1;
          const args = split(text.slice(open + 1, close(mask, open)));
          const mode = args[1]?.replace(/^this\./, "");
          if (mode && (/^"(?:-c|\/c)"$/.test(mode) || fn.switches.has(mode)))
            emit("ANVIL-R008", value(args[2] ?? ""), locate(input, line, PROCESS_BUILDER));
        }
      }
      if (js || ext === ".py" || ext === ".php") {
        // A method such as SQLModel's `session.exec(…)` is not the builtin.
        const evaluation = argument(
          ext === ".py" ? /(?<![\w.])(?:eval|exec)\s*\(/ : /(?<![\w$.])eval\s*\(|\bnew\s+Function\s*\(/
        );
        if (evaluation) emit(js ? "ANVIL-R001" : "ANVIL-R009", value(evaluation));
        const mongo =
          /["']?\$(?:where|function|accumulator)["']?\s*(?::|=>)\s*(?:\{\s*["']?(?:body|init|accumulate|merge|finalize)["']?\s*:\s*)?([^,}]+)/.exec(
            text
          );
        if (mongo) emit("ANVIL-R012", value(mongo[1]!));
      }
      const assign = /^(?:[\w.<>?]+\s+)*(\$?\w+)\s*(?::\s*\w+\s*)?:?=(?!=|>)\s*(.*)$/.exec(text);
      const returns = /^return\s+(.+)/.exec(text);
      // `const { id, name: label = "x" } = req.query`
      const taken = js ? /^(?:const|let|var)\s*\{([^{}]*)\}\s*(?::\s*[^=]+)?=(?!=|>)\s*(.*)$/.exec(text) : null;
      if (taken) {
        const all = value(taken[2]!).map(({ whole: _, ...flow }) => flow);
        for (const part of split(taken[1]!)) {
          const local = /^(?:\.\.\.)?\w+\s*(?::\s*(\w+))?/.exec(part);
          if (!local) continue;
          const field = local[1] ?? /\w+/.exec(part)![0];
          vars.set(
            field,
            all.map((flow) => (typeof flow.from === "number" ? flow : { ...flow, from: { ...flow.from, field } }))
          );
        }
        continue;
      }
      const values = value(assign?.[2] ?? returns?.[1] ?? text);
      if (assign) {
        tested.delete(assign[1]!);
        const own = ext === ".rb" && UPLOADED.test(assign[2]!);
        vars.set(assign[1]!, own || reported.has(file + ":" + line) ? [] : values);
      }
      if (returns || (ext === ".rb" && instruction === body.at(-1))) result.returns.push(...values);
    }
    result.returns = dedup(result.returns);
    active.delete(fn);
    const entries = cache.get(fn) ?? new Map();
    entries.set(remaining, result);
    cache.set(fn, entries);
    return result;
  }
  return summarize;
}

/** Rails and Rack choose where an uploaded file is stored. */
const UPLOADED = /\.(?:tempfile(?:\.path)?|path)\s*$/;
/**
 * The value in a test that turns a request away: `if (!NAME.test(x))`, `if x not in ALLOWED:`,
 * `raise … unless valid_name?(x)`. What the test allows is not known, but someone thought about it.
 */
/** Splits a template at the end of the server's name. Both parts are templates again. */
function hostPart(expr: string): [string, string] | undefined {
  const start = /^(?:\x60|f["'])(?:https?:\/\/)?/.exec(expr)?.[0];
  if (!start) return undefined;
  const quote = expr.at(-1)!;
  let depth = 0;
  for (let i = start.length; i < expr.length - 1; i++) {
    const ch = expr[i]!;
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (depth) continue;
    else if (ch === "\x60") return undefined;
    else if (/[/?#]/.test(ch) && expr[i + 1] !== "/" && expr[i - 1] !== "/")
      return expr.indexOf("{", i) < 0
        ? undefined
        : [expr.slice(0, i) + quote, start.replace(/https?:\/\//, "") + expr.slice(i)];
  }
  return undefined;
}

/** The two results of `a ? b : c` at the top of an expression. */
function branches(expr: string): [string, string] | undefined {
  const mask = blankQuotedStrings(expr).replace(/\x60(?:\\.|[^\x60\\])*\x60/g, (m) => " ".repeat(m.length));
  let depth = 0;
  let nested = 0;
  let from = -1;
  for (let i = 0; i < mask.length; i++) {
    const ch = mask[i]!;
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) {
      if (--depth < 0) return undefined;
    } else if (depth) continue;
    else if (ch === "?") {
      if (/[?.]/.test(mask[i + 1] ?? "") && !/^\?\.\d/.test(mask.slice(i))) i++;
      else if (from < 0) from = i + 1;
      else nested++;
    } else if (ch === ":" && from >= 0 && nested-- === 0) return [expr.slice(from, i).trim(), expr.slice(i + 1).trim()];
  }
  return undefined;
}

function rejected(text: string): string[] {
  const value = String.raw`(\$?[\w$]+(?:\.[\w$]+|\[[^\]\s]+\])*)`;
  const call = String.raw`(?:Object\.keys\([\w$.]+\)\.includes|\[[^\]]{0,300}\]\.includes|[\w$.\/^\\[\]+*{},:?!()|-]*\.(?:test|includes|has|contains|Contains|MatchString|IsMatch|match|fullmatch)|(?:\w+\.)*\w*(?:valid|allowed|safe|permitted|whitelist)\w*\??|in_array|array_key_exists|preg_match)`;
  for (const pattern of [
    // `if (!allowed.has(new URL(\`https://${host}\`).hostname)) throw …`
    new RegExp(
      String.raw`\bif\s*\([^;{]{0,200}?!\s*[\w$.]+\.(?:has|includes)\s*\(\s*new\s+URL\s*\(\s*(?:\x60[^\x60$]*\$\{\s*)?${value}`
    ),
    new RegExp(
      String.raw`\b(?:if|elif)\s*\(?\s*(?:[^;{]{0,200}(?:&&|\|\|)\s*)?(?:!|not\s+)\s*${call}\s*\((?:[^(),]*,\s*)?${value}\s*[,)]`,
      "i"
    ),
    new RegExp(String.raw`\b(?:if|elif)\s+${value}\s+not\s+in\b`),
    new RegExp(String.raw`\bif\s*\(\s*!\s*\(\s*${value}\s+in\b`),
    new RegExp(String.raw`\bunless\s+${call}\s*\(\s*${value}\s*[,)]`, "i"),
    new RegExp(String.raw`\b(?:unless\s+|if\s+!)${value}\.(?:match\?|in\?)`),
    // `if (!known[name]) throw …`
    new RegExp(String.raw`\bif\s*\(\s*!\s*\w+\[${value}\]\s*\)`),
  ]) {
    const found = pattern.exec(text)?.[1];
    if (!found) continue;
    // `if (!valid(a) || !valid(b))` tests both.
    const more = new RegExp(
      String.raw`(?:&&|\|\||\bor\b|\band\b)\s*(?:!|not\s+)\s*${call}\s*\(\s*${value}\s*[,)]`,
      "gi"
    );
    return [found, ...Array.from(text.matchAll(more), (match) => match[1]!)];
  }
  return [];
}

interface Rule {
  id: string;
  title: string;
  recommendation: string;
  extensions?: readonly string[];
}
// The constructor call itself, not a `ProcessBuilder builder =` declaration on the line above.
const PROCESS_BUILDER = /(?:\bnew\s+|^\s*|[=(,:]\s*)ProcessBuilder\s*\(/;
// Evidence starts at the process call when it sits mid-way through a continued argument list.
function sinkText(text: string) {
  const call = /\bnew\s+ProcessBuilder\s*\(/.exec(text);
  if (!call || !/^\s*[\w.]+\s*,/.test(text)) return text.trim();
  // Keep the call up to its closing parenthesis, without the rest of the outer argument list.
  let depth = 0;
  for (let i = call.index; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return text.slice(call.index, i + 1);
  }
  return text.slice(call.index).trim();
}

export function reviewTaint(
  inputs: Input[],
  findings: ReviewFinding[],
  suppressions: InlineSuppressionRecord[],
  rules: Rule[]
) {
  const seen = new Set(
    [...findings, ...suppressions]
      .filter((f) => ("builderLine" in f && f.builderLine) || /^ANVIL-R0(?:07|08|09|12)$/.test(f.ruleId))
      .map((f) => f.file + ":" + f.line)
  );
  const groups = new Map<string, Input[]>();
  for (const input of inputs) {
    const ext = family(input.extension);
    const files = groups.get(ext) ?? [];
    files.push(input);
    groups.set(ext, files);
  }
  for (const [ext, files] of groups) {
    const sources = frameworks.filter((r) => r.extensions.includes(ext));
    const possible = (s: string) =>
      sources.some((r) => r.expression?.test(s) || r.parameter?.test(s) || r.route?.test(s));
    const roots = new Set(files.filter((input) => possible(input.source)));
    if (!roots.size) continue;
    const functions = files.flatMap((input) =>
      roots.has(input) || input.source.includes("(") ? indexFile(input, sources) : []
    );
    const summarize = summaries(functions, seen, recordTypes(files, ext));
    for (const fn of functions) {
      if (!roots.has(fn.input)) continue;
      if (
        ext !== ".rb" &&
        !fn.sources.size &&
        !possible(fn.inline) &&
        !fn.input.lines.slice(fn.start + 1, fn.end).some(possible)
      )
        continue;
      for (const sink of summarize(fn, 3).sinks) {
        const { id, flow } = sink;
        const from = flow.from;
        if (typeof from === "number") continue;
        // A shared helper in another file is reported where this caller hands it the value.
        const input = sink.call?.input ?? sink.input;
        const line = sink.call?.line ?? sink.line;
        const reaches = sink.call
          ? " reaches " + sinkText(sink.input.lines[sink.line - 1]!) + " (" + sink.input.file + ":" + sink.line + ")"
          : "";
        const location = input.file + ":" + line;
        // A same-file flow replaces the fragment advisory on the same line. A flow from another
        // file is reported at the caller, so the fragment keeps its own advisory where it is written.
        if (id === "ANVIL-R007" && ext === ".rb" && !sink.call) {
          const advisory = findings.findIndex(
            (f) => f.ruleId === "ANVIL-R013" && f.file === sink.input.file && f.line === sink.line
          );
          if (advisory >= 0) findings.splice(advisory, 1);
        }
        const requestRule = requestRules.find((r) => r.id === id);
        const key = requestRule ? location + ":" + id : location;
        if (seen.has(key)) continue;
        const meta =
          requestRule ?? rules.find((r) => r.id === id && (!r.extensions || r.extensions.includes(input.extension)));
        if (!meta) continue;
        seen.add(key);
        const suppression = input.suppression(id, line);
        if (suppression) {
          if (!suppressions.some((s) => s.file === input.file && s.line === line && s.ruleId === id))
            suppressions.push(suppression);
          continue;
        }
        if (id === "ANVIL-R017" && ext === ".py" && !sink.call) {
          const advisory = findings.findIndex(
            (f) =>
              f.file === input.file && f.line === line && f.ruleId === "ANVIL-R010" && f.title === "Unsafe YAML loader"
          );
          if (advisory >= 0) findings.splice(advisory, 1);
        }
        // Existing line findings were already counted in `seen`; this only refreshes a replaced one.
        const existing = findings.find((f) => f.file === input.file && f.line === line && f.ruleId === id);
        const finding: ReviewFinding = {
          file: input.file,
          line,
          ruleId: id,
          severity: "high",
          confidence: "high",
          title: meta.title,
          recommendation: meta.recommendation,
          requestSource: { file: from.file, line: from.line },
          ...(sink.call ? { requestSink: { file: sink.input.file, line: sink.line } } : {}),
          evidence:
            sinkText(input.lines[line - 1]!) +
            " — request value '" +
            from.name +
            "' (" +
            from.file +
            ":" +
            from.line +
            ")" +
            reaches +
            " via " +
            flow.via.map((n) => n + "()").join(" → "),
        };
        if (existing) Object.assign(existing, finding);
        else findings.push(finding);
      }
    }
  }
}
