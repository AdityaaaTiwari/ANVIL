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
    "lib.rs": 'sqlx::query(&format!("SELECT {}", x));\nCommand::new("sh").arg("-c").arg(format!("run {}", x));',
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
