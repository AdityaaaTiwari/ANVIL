import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { reviewProject } from "../src/core/code-review.js";
import { evaluateGate } from "../src/core/policy-engine.js";

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-taint-")));
  vi.stubEnv("HOME", root);
  vi.stubEnv("USERPROFILE", root);
  vi.stubEnv("GIT_CONFIG_GLOBAL", path.join(root, "empty"));
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});
async function review(files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, text);
  }
  return (await reviewProject(root, { all: true })).findings;
}
describe("request destinations", () => {
  it.each([
    ["js", "fs.readFileSync(req.query.p)", 14],
    ["ts", "const p = req.body.path;\nres.sendFile(p)", 14],
    ["js", "fs.writeFile(path.join(root,req.params.file),data)", 14],
    ["py", 'open(request.args["p"])', 14],
    ["go", 'os.ReadFile(r.FormValue("p"))', 14],
    ["php", 'include($_GET["p"])', 14],
    ["php", 'require_once $_GET["p"]', 14],
    ["js", "fetch(req.query.url)", 15],
    ["js", 'fetch("https://" + req.query.host + "/users")', 15],
    ["py", "requests.get(request.args.get('url'))", 15],
    ["js", 'res.send("<b>" + req.query.n + "</b>")', 16],
    ["php", 'echo $_GET["n"]', 16],
    ["py", "yaml.load(request.data)", 17],
    ["py", "yaml.load(request.data, Loader=yaml.Loader)", 17],
    ["java", "new ObjectInputStream(q.getInputStream()).readObject()", 17],
    ["rb", "Marshal.load(params[:d])", 17],
  ] as const)("tracks %s %s", async (ext, source, id) => {
    const findings = await review({ ["app." + ext]: source });
    expect(findings).toMatchObject([{ ruleId: "ANVIL-R0" + id, requestSource: { line: 1 }, severity: "high" }]);
  });
  it.each([
    ["js", "fs.readFileSync(path.basename(req.query.p))"],
    ["py", "open(secure_filename(request.args['p']))"],
    ["go", 'os.ReadFile(filepath.Base(r.FormValue("p")))'],
    ["js", "fs.writeFile(localName,req.body.data)"],
    [
      "js",
      "const p=path.resolve(root,req.params.p);\nif (!p.startsWith(root + path.sep)) throw Error();\nfs.readFileSync(p)",
    ],
    ["js", 'const url="https://api.example.com/users/" + req.params.id;\nfetch(url)'],
    ["js", 'fetch("https://api.example.com/users/" + req.params.id)'],
    ["js", 'res.type("text/plain").send(req.query.n)'],
    ["js", "res.json(req.query.n)"],
    ["js", "res.send({name:req.query.n})"],
    ["js", "res.send(escapeHtml(req.query.n))"],
    ["js", 'res.render("page",{name:req.query.n})'],
    ["py", "p=request.args['p']\nopen(path)\nyaml.load(request.data, Loader=yaml.SafeLoader)"],
    ["php", "echo htmlspecialchars($_GET['n'])"],
    ["rb", "other=params[:d]\nMarshal.load(local)"],
  ])("leaves safe %s %s alone", async (ext, source) => {
    expect(await review({ ["app." + ext]: source })).toEqual([]);
  });
  it("reports a cross-file call at the request and honors suppression", async () => {
    const findings = await review({
      "routes.js": "read(req.query.name);\n// anvil-disable-next-line ANVIL-R015 -- local mock\nfetch(req.query.url);",
      "files.js": "function read(p) { fs.readFileSync(p); }",
    });
    expect(findings).toMatchObject([{ ruleId: "ANVIL-R014", file: "routes.js", requestSink: { file: "files.js" } }]);
  });
});

const fixtures = [
  [
    "Spring",
    "java",
    "void page(@RequestParam String input) {",
    "input",
    "void read(String value) {",
    "stmt.executeQuery",
    "}",
  ],
  [
    "JAX-RS",
    "java",
    'void page(@QueryParam("text") String input) {',
    "input",
    "void read(String value) {",
    "stmt.executeQuery",
    "}",
  ],
  [
    "Servlet",
    "java",
    "void page(Request request) {",
    'request.getParameter("text")',
    "void read(String value) {",
    "stmt.executeQuery",
    "}",
  ],
  [
    "Kotlin",
    "kt",
    "fun page(@PathVariable input: String) {",
    "input",
    "fun read(value: String) {",
    "stmt.executeQuery",
    "}",
  ],
  ["ASP.NET", "cs", "void Page([FromQuery] string input) {", "input", "void read(string value) {", "db.Query", "}"],
  ["Flask", "py", "def page():", "request.args.get('text')", "def read(value):", "cursor.execute", ""],
  ["Django", "py", "def page(request):", "request.POST['text']", "def read(value):", "cursor.execute", ""],
  ["FastAPI", "py", "@router.get('/page')\ndef page(input: str):", "input", "def read(value):", "cursor.execute", ""],
  ["Express", "js", "function page(req) {", "req.query.text", "function read(value) {", "db.query", "}"],
  [
    "Express TS",
    "ts",
    "function page(req: Request) {",
    "req.body.text",
    "function read(value: string) {",
    "db.query",
    "}",
  ],
  [
    "net/http",
    "go",
    "func page(r *http.Request) {",
    'r.URL.Query().Get("text")',
    "func read(value string) {",
    "db.Exec",
    "}",
  ],
  ["gin", "go", "func page(c *gin.Context) {", 'c.Param("text")', "func read(value string) {", "db.Query", "}"],
  ["PHP", "php", "function page() {", "$_GET['text']", "function read($value) {", "$db->query", "}"],
  ["Rails", "rb", "def page", "params[:text]", "def read(value)", "Book.find_by_sql", "end"],
] as const;
for (const [framework, ext, header, source, helper, sql, end] of fixtures) {
  describe(framework, () => {
    const value = ext === "php" ? "$value" : "value";
    const run = (body: string) =>
      review({ ["page." + ext]: [header, "  " + body, end, helper, "  " + sql + "(" + value + ")", end].join("\n") });
    it("reports direct request data", async () => {
      expect(await run(sql + "(" + source + ")")).toMatchObject([
        {
          ruleId: "ANVIL-R007",
          severity: "high",
          confidence: "high",
          evidence: expect.stringContaining("request value"),
        },
      ]);
    });
    it("follows the helper parameter", async () => {
      expect(await run("read(" + source + ")")).toMatchObject([
        { line: framework === "FastAPI" ? 6 : 5, evidence: expect.stringMatching(/via \w+\(\) → read\(\)/) },
      ]);
    });
    it("ignores bound values", async () => {
      expect(await run(sql + '("SELECT item FROM items WHERE id=?", ' + source + ")")).toEqual([]);
    });
    it("ignores a logged value and a constant argument", async () => {
      expect(await run("log(" + source + ')\n  read("fixed")')).toEqual([]);
    });
  });
}
const controller = `class Page {
 void show(@RequestParam("label") String input) {
  String label = build(input);
  runner.execute(null, label, Map.of("key", "value"));
 }
 String build(String name) { return "print " + name; }
}`;
const service = `class Runner {
 private String mode = "-c";
 void execute(File dir, String text, Map<String,String> env) {
  new ProcessBuilder(shell, mode, text);
 }
}`;
it("follows a returned value to a unique cross-file call and resolves the class switch", async () => {
  const files = { "Page.java": controller, "Runner.java": service };
  expect(await review(files)).toMatchObject([
    {
      file: "Page.java",
      line: 4,
      ruleId: "ANVIL-R008",
      requestSink: { file: "Runner.java", line: 4 },
      evidence: expect.stringContaining(
        "'input' (Page.java:2) reaches new ProcessBuilder(shell, mode, text); (Runner.java:4)"
      ),
    },
  ]);
  expect(await review({ "Runner.java": service.replace("shell, mode", 'shell, "-c"') })).toHaveLength(1);
  expect(await review({ "Other.java": service.replace("Runner", "Other") })).toEqual([]);
});
it("honors each explicit cleaner and resets a reassigned binding", async () => {
  const files: Record<string, string> = {};
  for (const [i, clean] of [
    "parseInt",
    "Number",
    "int",
    "Integer.parseInt",
    "strconv.Atoi",
    "UUID.fromString",
    "shlex.quote",
    "escapeshellarg",
  ].entries()) {
    files["clean" + i + ".js"] = [
      "let item = req.body.item;",
      "db.query(" + clean + "(item));",
      "item = 'fixed';",
      "db.query(item);",
    ].join("\n");
  }
  expect(await review(files)).toEqual([]);
});
it("resolves a multiline parameter, reassignment and a returned string by arity", async () => {
  const files = {
    "api.java": `public String page(
    @RequestParam("label") String input,
    int limit) {
   String label = "fixed";
   label = input;
   return run(formatLabel(label));
 }
 private String formatLabel(String word) { return String.join(" ", "prefix", word); }`,
    "store.java": `class Store {
  String run(String text) { return stmt.executeQuery(text); }
  String run(String text, int extra) { return "constant"; }
 }`,
  };
  expect(await review(files)).toMatchObject([
    {
      file: "api.java",
      line: 6,
      requestSource: { file: "api.java", line: 2 },
      requestSink: { file: "store.java", line: 2 },
      evidence: expect.stringContaining("page() → formatLabel() → run()"),
    },
  ]);
});
it("isolates methods from module-level code and quoted text", async () => {
  expect(
    await review({
      "page.ts": `function show() {
  const query = req.body.text;
  log(query);
}
db.query(query);`,
    })
  ).toEqual([]);
});
it("bounds summaries to three calls and stops recursion", async () => {
  const make = (last: string) => `function page(req) { a(req.body.q); }
 function a(x) { b(x); }
 function b(x) { c(x); }
 function c(x) { ${last} }
 function d(x) { db.query(x); }`;
  expect(await review({ "page.js": make("db.query(x);") })).toHaveLength(1);
  expect(await review({ "page.js": make("d(x);") })).toEqual([]);
  expect(await review({ "page.js": make("a(x);") })).toEqual([]);
});
it("clears values and ignores comments, quoted examples, arrays and fixture paths", async () => {
  expect(
    await review({
      "page.py": `def show():
  x = request.form['item']
  cursor.execute(int(x))
  subprocess.run(["tool", x])
  # cursor.execute(x)
  print("cursor.execute(x)")
  x = "fixed"
  cursor.execute(x)`,
      "examples/demo.js": "db.query(req.query.text)",
      "fixtures/sample.ts": "db.query(req.body.text)",
    })
  ).toEqual([]);
});
it("deduplicates builders, promotes shell calls and honors justified suppression", async () => {
  const files = {
    "page.js": `const source = req.query.item;
 const q = "SELECT item FROM items WHERE id=" + source;
 db.query(q);
 exec(source);
 // anvil-disable-next-line ANVIL-R007 -- reviewed
 db.query(source);`,
  };
  expect(await review(files)).toMatchObject([
    { line: 2, ruleId: "ANVIL-R007" },
    { line: 4, ruleId: "ANVIL-R002", severity: "high", confidence: "high" },
  ]);
});
it("retains one-hop evidence when that pass already reported the same call", async () => {
  const findings = await review({
    "jobs.js": 'const label = req.body.name;\nconst command = "print " + label;\nexec(command);',
  });
  expect(findings).toMatchObject([
    { ruleId: "ANVIL-R002", line: 3, builderLine: 2, evidence: expect.stringContaining("built from values on line 2") },
  ]);
});
it("keeps source locations through interpolation, aliasing and a split SQL call", async () => {
  const findings = await review({
    "search.py": `def search():
    field = request.values['field']
    query = f"filter {field}"
    copy = query
    rows = (
        cursor.execute(
            copy
        )
    )`,
  });
  expect(findings).toMatchObject([{ line: 6, ruleId: "ANVIL-R007", requestSource: { file: "search.py", line: 2 } }]);
});
it("tracks eval and NoSQL values without duplicate line findings", async () => {
  expect(
    await review({ "page.js": "const input = req.body.filter;\neval(input);\ndb.find({$where: input});" })
  ).toMatchObject([
    { line: 2, ruleId: "ANVIL-R001" },
    { line: 3, ruleId: "ANVIL-R012" },
  ]);
});
it("includes each new request rule and Rust in a changed-lines gate", async () => {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  git("init", "-q");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-qm", "base");
  await review({
    "app.js": 'fs.readFileSync(req.query.p);\nfetch(req.query.url);\nres.send("<b>"+req.query.n+"</b>");',
    "app.py": "yaml.load(request.data)",
    "lib.rs":
      'sqlx::query(&format!("SELECT a FROM t WHERE b = {}", x));\nCommand::new("sh").arg("-c").arg(format!("run {}", x));',
  });
  git("add", ".");
  const gate = await evaluateGate(root, { diffOnly: true, changedLinesOnly: true });
  expect(gate.activeFindings.map((f) => f.id)).toEqual(
    expect.arrayContaining(["ANVIL-R007", "ANVIL-R008", "ANVIL-R014", "ANVIL-R015", "ANVIL-R016", "ANVIL-R017"])
  );
});

it("includes either changed endpoint in a diff and skips unrelated changes", async () => {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  git("init", "-q");
  const files = {
    "route.js": "function page(req) { read(req.query.text); }\n",
    "store.js": "function read(value) { db.query(value); }\n",
  };
  await review(files);
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "base");
  for (const [file, change, count] of [
    ["route.js", files["route.js"].replace("query", "body"), 1],
    ["store.js", files["store.js"].replace("query", "execute"), 1],
    ["route.js", files["route.js"] + "// note\n", 0],
  ] as const) {
    await review({ ...files, [file]: change });
    for (const changedLinesOnly of [false, true]) {
      const gate = await evaluateGate(root, { diffOnly: true, changedLinesOnly });
      expect(gate.activeFindings.filter((f) => f.id === "ANVIL-R007")).toHaveLength(count);
    }
  }
});

it("treats block keywords as statements, not method headers", async () => {
  const findings = await review({
    "Lesson.java": `class Lesson {
  public Result completed(@RequestParam String query) {
    return injectableQuery(query);
  }
  protected Result injectableQuery(String query) {
    try (var connection = dataSource.getConnection()) {
      synchronized (lock) {
        Statement statement = connection.createStatement();
        ResultSet results = statement.executeQuery(query);
      }
    }
    return null;
  }
}`,
  });
  expect(findings).toMatchObject([{ file: "Lesson.java", line: 9, ruleId: "ANVIL-R007" }]);
});
it("reads plain String parameters of a Spring handler, but not injected objects", async () => {
  const lesson = (signature: string) => `class Lesson {
  @PostMapping("/attack")
  @ResponseBody
  public Result completed(${signature}) {
    return run(query);
  }
  private Result run(String query) { return stmt.executeQuery(query); }
}`;
  expect(await review({ "A.java": lesson("String query") })).toMatchObject([{ line: 7, ruleId: "ANVIL-R007" }]);
  expect(await review({ "A.java": lesson("Query query") })).toEqual([]);
  expect(await review({ "A.java": lesson("String query").replace(/@PostMapping.*\n/, "") })).toEqual([]);
});
it("picks the class a typed receiver names when several define the method", async () => {
  const service = (name: string, body: string) => `class ${name} {
  public String search(User user, String title) { ${body} }
}`;
  const files = {
    "Search.java": `class Search {
  private final OrderService service;
  public String search(@CurrentUser User user, @RequestParam("title") String title) {
    return service.search(user, title);
  }
}`,
    "OrderService.java": service("OrderService", 'return stmt.executeQuery("q " + title);'),
    "OtherService.java": service("OtherService", "return title;"),
  };
  expect(await review(files)).toMatchObject([
    { file: "Search.java", line: 4, ruleId: "ANVIL-R007", requestSink: { file: "OrderService.java", line: 2 } },
  ]);
  expect(
    await review({ ...files, "Search.java": files["Search.java"].replace("OrderService service", "Object service") })
  ).toEqual([]);
});
it("resolves a switch argument chosen by a ternary and does not take a method named exec for the builtin", async () => {
  expect(
    await review({
      "Shell.java": `class Shell {
  public void run(@RequestParam String command) {
    String shell = windows() ? "cmd.exe" : "/bin/sh";
    String flag = windows() ? "/c" : "-c";
    new ProcessBuilder(shell, flag, command).start();
  }
}`,
    })
  ).toMatchObject([{ line: 5, ruleId: "ANVIL-R008" }]);
  expect(
    (
      await review({
        "items.py": `@router.get("/")
def read_items(session, limit: int = 100):
    statement = select(Item).limit(limit)
    return session.exec(statement).all()
`,
      })
    ).filter((f) => f.file === "items.py")
  ).toEqual([]);
});
it("skips Rails hash conditions and calls to the class's own execute method", async () => {
  expect(
    await review({
      "messages_controller.rb": `class MessagesController
  def show
    @message = Message.where(id: params[:id]).first
    Message.where(:id => params[:id])
  end
end
`,
      "Upload.java": `class Upload extends Base {
  public Result upload(@RequestParam("file") String file) {
    return super.execute(file);
  }
}`,
    })
  ).toEqual([]);
  expect(
    await review({
      "messages_controller.rb": `class MessagesController
  def show
    Message.where("id = #{params[:id]}")
  end
end
`,
    })
  ).toHaveLength(1);
});
it("reports a ProcessBuilder on the constructor line, not a declaration above it", async () => {
  const findings = await review({
    "Shell.java": `class Shell {
  public void run(@RequestParam String cmd) throws Exception {
    ProcessBuilder builder =
        new ProcessBuilder("sh", "-c", cmd);
    builder.start();
  }
}`,
  });
  expect(findings).toMatchObject([
    {
      file: "Shell.java",
      line: 4,
      ruleId: "ANVIL-R008",
      evidence: expect.stringMatching(/^new ProcessBuilder\("sh", "-c", cmd\);/),
    },
  ]);
});
it("names only the ProcessBuilder call a cross-file flow reaches", async () => {
  const findings = await review({
    "Page.java": `class Page {
  private final Runner runner;
  public void show(@RequestParam String input) {
    runner.go(input);
  }
}`,
    "Runner.java": `class Runner {
  public void go(String text) {
    start(
        text, new ProcessBuilder("sh", "-c", text), 5);
  }
}`,
  });
  expect(findings).toMatchObject([
    {
      file: "Page.java",
      line: 4,
      ruleId: "ANVIL-R008",
      evidence: expect.stringContaining(`reaches new ProcessBuilder("sh", "-c", text) (Runner.java:4)`),
    },
  ]);
});
/** Shapes from real projects that were reported at first although the request does not choose the destination. */
describe("request values that do not choose the destination", () => {
  const action = (body: string) => `class C < ApplicationController\n  def show\n${body}\n  end\nend\n`;
  const route = (body: string) => `module.exports = (req, res) => {\n${body}\n};\n`;
  it.each([
    ["tested.js", route("  const f = req.query.f;\n  if (!NAME.test(f)) {\n    return;\n  }\n  fs.readFileSync(f);")],
    ["member.js", route("  if (!names.includes(req.params.name)) return;\n  res.sendFile(req.params.name);")],
    [
      "listed.py",
      "@app.get('/f')\ndef f(name: str):\n    if name not in FILES:\n        raise X\n    return open(name)\n",
    ],
    [
      "match.rb",
      action('    d = params[:d]\n    raise X if !d.match?(/\\A\\h{40}\\z/)\n    send_file "#{base}/#{d}.js"'),
    ],
    ["entry.js", route("  const icon = icons[req.params.name];\n  res.sendFile(icon);")],
    ["render.py", "def get(request):\n    v = views[request.GET.get('v')].render()\n    return HttpResponse(v)\n"],
    ["stored.js", route("  const file = cache.get(req.query.id);\n  res.sendFile(file);")],
    [
      "row.py",
      "def get(request):\n    row = Call.objects.get(key=request.GET.get('k'))\n    return HttpResponse(row.body)\n",
    ],
    ["letter.rb", action('    send_file "#{base}/#{params[:user][0].upcase}.png"')],
    ["number.rb", action('    send_file "#{base}/#{params[:size].to_i}.png"')],
    ["upload.rb", action("    file = params[:file].tempfile\n    File.read(file)")],
    ["root.js", route("  return reply.sendFile(req.params.file, publicRoot);")],
    ["rootOption.js", route("  res.sendFile(req.params.file, { root: publicRoot, dotfiles: 'deny' });")],
    ["ivar.rb", "class Job\n  def run\n    File.read(@params)\n  end\nend\n"],
    ["base.js", route("  const root = 'https://example.org';\n  fetch(`${root}/list/${req.query.id}`);")],
    [
      "plain.js",
      route("  res.writeHead(200, { 'Content-Type': 'text/plain' });\n  res.end('Hello ' + req.query.name);"),
    ],
  ])("%s", async (file, text) => {
    expect(await review({ [file]: text })).toEqual([]);
  });
});
describe("request values that choose the destination", () => {
  const java = (body: string) =>
    `class D {\n  @PostMapping("/x")\n  public R run(@RequestParam String token) throws IOException {\n${body}\n  }\n}\n`;
  it.each([
    [
      "call.js",
      "ANVIL-R015",
      3,
      "module.exports = (req, res) => {\n  const url = req.query.url;\n  needle.get(url, (error, body) => {\n    res.end();\n  });\n};\n",
    ],
    [
      "base.js",
      "ANVIL-R015",
      3,
      "module.exports = (req, res) => {\n  const host = req.query.host;\n  fetch(`${host}/list`);\n};\n",
    ],
    [
      "tested.js",
      "ANVIL-R014",
      3,
      "module.exports = (req, res) => {\n  if (!req.query.f) return;\n  fs.readFileSync(req.query.f);\n};\n",
    ],
    ["default.py", "ANVIL-R014", 3, "def get(request):\n    name = request.GET.get('f')\n    return open(name)\n"],
    [
      "load.py",
      "ANVIL-R017",
      3,
      "def get(request):\n    raw = base64.b64decode(request.POST['state'])\n    return pickle.loads(raw)\n",
    ],
    [
      "Try.java",
      "ANVIL-R017",
      4,
      java(
        "    try (ObjectInputStream in =\n        new ObjectInputStream(new ByteArrayInputStream(decoder.decode(token)))) {\n      in.readObject();\n    }"
      ),
    ],
    [
      "file.rb",
      "ANVIL-R014",
      3,
      'class C < ApplicationController\n  def show\n    send_file "#{base}/#{params[:name]}", disposition: nil\n  end\nend\n',
    ],
  ])("%s", async (file, ruleId, line, text) => {
    expect(await review({ [file]: text })).toMatchObject([{ file, ruleId, line }]);
  });
  it("reads an interpolated PHP include", async () => {
    expect(await review({ "page.php": "<?php\ninclude \"pages/{$_GET['p']}.php\";\n" })).toMatchObject([
      { ruleId: "ANVIL-R014", line: 2 },
    ]);
  });
  it("still reports sendFile with other options or a callback", async () => {
    const text =
      "module.exports = (req, res) => {\n  res.sendFile(req.query.a, { maxAge: 5 });\n  res.sendFile(req.query.b, done => done());\n};\n";
    expect(await review({ "a.js": text })).toMatchObject([{ line: 2 }, { line: 3 }]);
  });
  it("follows super into the base class in another file", async () => {
    const findings = await review({
      "Base.java":
        "abstract class Base {\n  R save(MultipartFile file, String name) {\n    File target = new File(dir, name);\n    FileCopyUtils.copy(file.getBytes(), target);\n    return ok();\n  }\n}\n",
      "Upload.java":
        'class Upload extends Base {\n  @PostMapping("/x")\n  public R run(@RequestParam MultipartFile file, @RequestParam String name) {\n    return super.save(file, name);\n  }\n}\n',
    });
    expect(findings).toMatchObject([{ file: "Upload.java", line: 4, ruleId: "ANVIL-R014" }]);
  });
});
describe("request values of more frameworks", () => {
  const js = (read: string) => `router.get("/u", async (ctx, req, c) => {\n  fs.readFileSync(${read});\n});\n`;
  const go = (read: string) => `func h(c echo.Context, r *http.Request) error {\n\tos.Open(${read})\n\treturn nil\n}\n`;
  const py = (read: string) => `def x(request):\n    open(${read})\n`;
  const php = (read: string) =>
    `<?php\nclass C {\n  public function show(Request $request) {\n    return file_get_contents(${read});\n  }\n}\n`;
  it.each([
    ["a.js", js("ctx.query.id"), "Koa"],
    ["a.js", js("ctx.request.body.id"), "Koa"],
    ["a.js", js("ctx.headers.id"), "Koa"],
    ["a.js", js("req.cookies.id"), "Express"],
    ["a.js", js("c.req.param('id')"), "Hono"],
    ["a.js", 'app.get("/u", async (request, reply) => {\n  fs.readFileSync(request.params.id);\n});\n', "Fastify"],
    ["a.go", go('c.QueryParam("id")'), "echo"],
    ["a.go", go('c.Param("id")'), "echo"],
    ["a.go", go('c.GetHeader("id")'), "gin"],
    ["a.go", go('c.DefaultQuery("id", "1")'), "gin"],
    ["a.go", go('r.Header.Get("id")'), "net/http"],
    ["a.go", go('r.PathValue("id")'), "net/http"],
    ["a.py", py('request.headers.get("User-Agent")'), "Flask"],
    ["a.py", py('request.COOKIES["id"]'), "Django"],
    ["a.py", py('request.META["HTTP_X"]'), "Django"],
    ["a.php", php("$request->input('name')"), "Laravel"],
    ["a.php", php("request('name')"), "Laravel"],
    ["a.php", php("request()->query('name')"), "Laravel"],
    ["a.php", php("Request::input('name')"), "Laravel"],
  ])("%s: %#", async (file, text) => {
    const findings = await review({ [file]: text });
    expect(findings.map((finding) => finding.ruleId)).toEqual(["ANVIL-R014"]);
  });
  it.each([
    [
      "a.js",
      'router.get("/u", async (ctx) => {\n  await db.query("SELECT a FROM t WHERE b = ?", [ctx.query.id]);\n});\n',
    ],
    [
      "a.go",
      'func h(c echo.Context) error {\n\tdb.Query("SELECT a FROM t WHERE b = $1", c.QueryParam("id"))\n\treturn nil\n}\n',
    ],
    [
      "a.py",
      'def x(request):\n    cursor.execute("SELECT a FROM t WHERE b = %s", (request.headers.get("User-Agent"),))\n',
    ],
    [
      "a.php",
      "<?php\nclass C {\n  public function show(Request $request) {\n    return DB::select('SELECT a FROM t WHERE b = ?', [$request->input('name')]);\n  }\n}\n",
    ],
  ])("leaves a bound parameter alone in %s", async (file, text) => {
    expect(await review({ [file]: text })).toEqual([]);
  });
  const run = (clean: string) => ({
    js: `app.get("/u", (req, res) => {\n  const n = ${clean};\n  fs.readFileSync(n);\n});\n`,
    py: `def x(request):\n    n = ${clean}\n    return open(n)\n`,
    go: `func h(w http.ResponseWriter, r *http.Request) {\n\tn := ${clean}\n\tos.Open(n)\n}\n`,
    java: `class C {\n  @GetMapping("/x")\n  void x(@RequestParam String v) {\n    var n = ${clean};\n    new FileReader(n);\n  }\n}\n`,
    php: `<?php\n$n = ${clean};\nreadfile($n);\n`,
  });
  it.each([
    ["js", "Number.parseInt", "req.query.n"],
    ["js", "Number.parseFloat", "req.query.n"],
    ["js", "parseFloat", "req.query.n"],
    ["py", "float", 'request.GET["n"]'],
    ["go", "strconv.ParseInt", 'r.FormValue("n")'],
    ["go", "strconv.ParseFloat", 'r.FormValue("n")'],
    ["java", "Long.parseLong", "v"],
    ["java", "Double.parseDouble", "v"],
    ["php", "intval", "$_GET['n']"],
  ] as const)("%s: %s makes a number", async (ext, name, read) => {
    expect(await review({ ["a." + ext]: run(`${name}(${read})`)[ext] })).toEqual([]);
    expect(await review({ ["a." + ext]: run(read)[ext] })).toMatchObject([{ ruleId: "ANVIL-R014" }]);
  });
  it.each(["int.Parse", "long.Parse"])("C#: %s makes a number", async (name) => {
    const action = (value: string) =>
      `class C {\n  public IActionResult X([FromQuery] string v) {\n    var n = ${value};\n    return Ok(File.ReadAllText(n));\n  }\n}\n`;
    expect(await review({ "a.cs": action(name + "(v)") })).toEqual([]);
    expect(await review({ "a.cs": action("v") })).toMatchObject([{ ruleId: "ANVIL-R014" }]);
  });
});
describe("which part of an address the request chooses", () => {
  const get = (...lines: string[]) => ({
    "a.js": `const root = "https://a.example";\nconst api = "https://a.example/v1/";\nmodule.exports = async (ctx) => {\n  const id = ctx.query.id;\n${lines.map((l) => "  " + l).join("\n")}\n};\n`,
  });
  it.each([
    ["fetch(`${api}${id}`);"],
    ["fetch(api + id);"],
    ["fetch(`${root}/x/${id}`);"],
    ["const url = id ? `${root}/x/${id}` : root;", "fetch(url);"],
    ["const rest = id === 'a' ? '' : `/${id}`;", "fetch(`${root}${rest}`);"],
    ["let url = `${api}${id}`;", "url = url + id;", "fetch(url);"],
    ["const url = known[id] ? api : root;", "fetch(url);"],
    ["const url = `${root}${id ? `/x/${id}` : ''}`;", "fetch(url);"],
    ["const url = id ? (id.x ? `${root}/a/${id}` : `${root}/b/${id}`) : root;", "fetch(url);"],
    [
      "const url = `https://${id}.a.example/`;",
      "if (!isValidHost(id)) {",
      "  throw new Error('bad');",
      "}",
      "fetch(url);",
    ],
    ["if (!id.endsWith('.eth') && !isValidHost(id)) throw new Error('bad');", "fetch(`https://${id}.a.example/`);"],
    ["await users.fetch(id);"],
    ["if (!['a', 'b'].includes(id)) throw new Error('bad');", "fetch(`https://${id}.a.example/`);"],
    ["if (!allowed.has(new URL(`https://${id}`).hostname)) throw new Error('bad');", "fetch(`https://${id}/x`);"],
    [
      "const b = ctx.query.b;",
      "if (!isValidHost(id) || !isValidHost(b)) throw new Error('bad');",
      "fetch(`https://${b}.a.example/`);",
    ],
    ["const shop = known[id];", "fetch(`https://${shop}.a.example/${id}`);"],
    ["if (!known[id]) throw new Error('unknown');", "fetch(`https://${id}.a.example/`);"],
    ["if (!Object.keys(known).includes(id)) throw new Error('unknown');", "fetch(`https://${id}.a.example/`);"],
  ])("only the path: %s", async (...lines) => {
    expect(await review(get(...lines))).toEqual([]);
  });
  it.each([
    ["fetch(id);"],
    ["fetch(`https://${id}/x`);"],
    ["fetch(`https://${id}.a.example/`);"],
    ["fetch(`https://${id}.a.example/x/${root}`);"],
    ["fetch(`${root}${id}`);"],
    ["fetch(root + id);"],
    ["const url = id ? id : root;", "fetch(url);"],
    ["const scheme = 'https';", "fetch(`${scheme}://${id}/x`);"],
    ["fetch(new URL(id).href);"],
    [
      "const { a, b } = ctx.query;",
      "if (!isValidHost(a)) throw new Error('bad');",
      "fetch(`https://${b}.a.example/`);",
    ],
  ])("the server: %s", async (...lines) => {
    expect(await review(get(...lines))).toMatchObject([{ ruleId: "ANVIL-R015" }]);
  });
});
it.each(['f("(")', 'a["*+"]', 'b + "\\\\"', "$root", "(", "["])(
  "does not fail on an address that starts with ${%s}",
  async (first) => {
    const text = `const $root = "https://a.example";\nmodule.exports = (ctx) => {\n  const id = ctx.query.id;\n  fetch(\`\${${first}}\${id}\`);\n};\n`;
    const rules = (await review({ "a.js": text })).map((finding) => finding.ruleId);
    expect(rules).toEqual(first === "$root" ? ["ANVIL-R015"] : []);
  }
);
describe("JavaScript objects and destructuring", () => {
  const handler = (...lines: string[]) => ({
    "a.js": `module.exports = async (req, res) => {\n${lines.map((l) => "  " + l).join("\n")}\n};\n`,
  });
  it.each([
    ["const { id } = req.params;", "await db.query(sql + id);"],
    ["const { name: id, page = 1 } = req.query;", "await db.query(sql + id);"],
    ["const { id }: Params = req.params;", "await db.query(sql + id);"],
    ["const query = req.query;", "await db.query(sql + query.id);"],
    ["await db.query({ text: sql + req.query.id });"],
  ])("finds %s", async (...lines) => {
    expect(await review(handler(...lines))).toMatchObject([{ ruleId: "ANVIL-R007" }]);
  });
  it.each([
    ["const { id } = req.params;", "await db.query(sql, [id]);"],
    ["await validate.query(req.query, schema);"],
    ["const { id } = req.params;", 'await store.query("users").findOne({ where: { id } });'],
    ["const { id } = req.params;", "await db.query(id).update({ a: 1 });"],
    ["await contentAPI.sanitize.query(req.body, schema);"],
    ["await notion.databases.query({ database_id: req.params.id });"],
    ["await ofetch.raw(req.params.id && base);"],
    ["const { id } = await load(req.params.id);", "await db.query(sql + id);"],
  ])("leaves %s alone", async (...lines) => {
    expect((await review(handler(...lines))).filter((finding) => finding.ruleId === "ANVIL-R007")).toEqual([]);
  });
});
describe("facts that hold across helpers", () => {
  it("knows an escape helper of the project, for HTML only", async () => {
    const app = (use: string) =>
      `def escape(text):\n    return text.replace("<", "&lt;")\ndef page(request):\n    name = escape(request.GET["n"])\n    ${use}\n`;
    expect(await review({ "a.py": app('return HttpResponse("<b>" + name)') })).toEqual([]);
    expect(await review({ "a.py": app('cursor.execute("SELECT a FROM t WHERE b = \'" + name + "\'")') })).toMatchObject(
      [{ ruleId: "ANVIL-R007" }]
    );
  });
  it("keeps a fixed host when a helper sends the request", async () => {
    const files = (url: string) => ({
      "send.js": "async function load(url) {\n  return fetch(url);\n}\nmodule.exports = { load };\n",
      "page.js": `const base = "https://example.org";\nmodule.exports = async (req, res) => {\n  res.json(await load(${url}));\n};\n`,
    });
    expect(await review(files("`${base}/list?id=${req.query.id}`"))).toEqual([]);
    expect(await review(files("`${req.query.host}/list`"))).toMatchObject([{ file: "page.js", ruleId: "ANVIL-R015" }]);
  });
  it("does not take a parameter named params for the Rails request", async () => {
    const service =
      "class Close\n  def call(params:)\n    Topic.where(id: params.topic_ids).order(params.sort)\n  end\nend\n";
    expect(await review({ "app/services/close.rb": service })).toEqual([]);
  });
});
describe("SQL text in Rust", () => {
  const query = (body: string) => `async fn run(pool: &Pool, name: &str, days: i64) {\n${body}\n}\n`;
  it.each([
    ["a table name", '    sqlx::query(&format!("SELECT a FROM {} LIMIT 1", TABLE)).execute(pool);'],
    ["a placeholder", '    sqlx::query(&format!("SELECT a FROM t WHERE id IN ({})", placeholders)).execute(pool);'],
    [
      "a reviewed statement",
      '    sqlx::query(AssertSqlSafe(format!("SELECT a FROM t WHERE b = {}", name))).execute(pool);',
    ],
    [
      "a name from a fixed list",
      '    for table in ["a", "b"] {\n        sqlx::query(&format!("DELETE FROM t WHERE k = \'{table}\'")).execute(pool);\n    }',
    ],
    ["a number", '    sqlx::query(&format!("SELECT a FROM t WHERE d > {}", days)).execute(pool);'],
  ])("does not report %s", async (_, body) => {
    expect(await review({ "src/db.rs": query(body) })).toEqual([]);
  });
  it("reports a value inside quotes, at the call", async () => {
    const body =
      "    let limit = 5;\n    sqlx::query(&format!(\"SELECT a FROM t WHERE b = '{}'\", name)).execute(pool);";
    expect(await review({ "src/db.rs": query(body) })).toMatchObject([{ ruleId: "ANVIL-R007", line: 3 }]);
  });
});
