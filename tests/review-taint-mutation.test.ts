import { describe, expect, it } from "vitest";
import type { InlineSuppressionRecord, ReviewFinding } from "../src/core/code-review.js";
import { blockCommentLines, LANGUAGE_RULES, multilineStringLines } from "../src/core/review-rules.js";
import { reviewTaint } from "../src/core/review-taint.js";

const sql = "ANVIL-R007",
  shell = "ANVIL-R008",
  evaluate = "ANVIL-R009",
  mongo = "ANVIL-R012",
  jsEval = "ANVIL-R001",
  jsShell = "ANVIL-R002";
const rules = [
  ...LANGUAGE_RULES,
  ...[jsEval, jsShell].map((id) => ({ id, title: id, recommendation: "Use a safe API" })),
];
type Files = Record<string, string>;
type Options = {
  findings?: ReviewFinding[];
  suppressions?: InlineSuppressionRecord[];
  disabled?: InlineSuppressionRecord[];
  catalog?: Parameters<typeof reviewTaint>[3];
};
// Exercise the public pass with in-memory files so the independent line rules cannot
// satisfy an assertion when the request pass misses a flow.
function review(files: Files, { findings = [], suppressions = [], disabled = [], catalog = rules }: Options = {}) {
  const inputs = Object.entries(files).map(([file, source]) => {
    const extension = file.slice(file.lastIndexOf(".")),
      lines = source.split("\n");
    return {
      file,
      source,
      extension,
      lines,
      insideComments: blockCommentLines(extension, lines),
      insideStrings: multilineStringLines(extension, lines),
      suppression: (id: string, line: number) =>
        disabled.find((d) => d.file === file && d.line === line && d.ruleId === id),
    };
  });
  reviewTaint(inputs, findings, suppressions, catalog);
  return findings;
}
function hit(file: string, line: number, source: number, ruleId = sql, from = file) {
  return { file, line, ruleId, confidence: "high", severity: "high", requestSource: { file: from, line: source } };
}
function check(file: string, source: string, ...expected: ReturnType<typeof hit>[]) {
  expect(review({ [file]: source })).toMatchObject(expected);
}

describe("function headers and boundaries", () => {
  it.each([
    "export const convert = async (a, b) => b",
    "let convert=(a,b)=>{ return b; }",
    "  var  convert  =  (a,b)  =>  b",
    "export default async function convert(a, b) { return b; }",
    "convert(a: string,b: string): string { return b; }",
    "function convert(\n a,\n b\n) { return b; }",
  ])("follows %s", (header) => {
    const line = header.split("\n").length + 1;
    const result = review({
      "page.ts": header + "\nconst key=req.query.id;\ndb.query(convert('a,b',key));\ndb.query(convert(key,'ok'));",
    });
    expect(result).toMatchObject([
      { ...hit("page.ts", line + 1, line), evidence: expect.stringContaining("<module>() → convert()") },
    ]);
  });
  it("keeps block arrows separate from following statements", () => {
    check(
      "a.jsx",
      "const send = (arg) => {\n db.query(arg)\n}\nsend(req.params.id)\ndb.query(arg)",
      hit("a.jsx", 2, 4)
    );
  });
  it("ignores a parenthesized initializer and an incomplete header", () => {
    check("a.ts", "const bad = (x) || {};\nfunction broken(\nbad(req.body.id)\ndb.query(x)");
  });
  it("splits nested and template arguments without losing arity", () => {
    check(
      "a.mjs",
      "function pass(a,b,c,d) { return d; }\ndb.query(pass([1,2],{x:1,y:2},\u0060a,b\u0060,req.body.x))",
      hit("a.mjs", 2, 2)
    );
  });
  it("keeps generic arguments and annotations out of parameter names", () => {
    check(
      "A.java",
      '@Trace("ok") @Check public static String copy(Map<A,B> tags, String text) throws IOException { return text; }\nvoid show(@RequestParam("id") @Valid String id) {\n  stmt.executeQuery(copy(Map.of("a", "b"), id));\n}',
      hit("A.java", 3, 2)
    );
  });
  it("accepts a Go receiver and a named return type", () => {
    check("a.go", 'func (s *Store) send(q string) error { db.Exec(q) }\ns.send(r.FormValue("q"))', hit("a.go", 1, 2));
  });
  it("respects the 15-line signature limit and attribution", () => {
    for (const count of [13, 14]) {
      const source = [
        "public void page(",
        ...Array<string>(count).fill("  String a,"),
        " @RequestParam String key) {",
        " stmt.executeQuery(key);",
        "}",
      ].join("\n");
      check("A.java", source, ...(count === 13 ? [hit("A.java", 16, 15)] : []));
    }
  });
  it("does not consume a following function after a truncated signature", () => {
    check("a.py", "def page():\n  db.execute(request.GET['q'])\ndef broken(", hit("a.py", 2, 2));
  });
  it("keeps nested blocks and ends a method at the outer brace", () => {
    check(
      "a.ts",
      "function page(req) {\n const q = req.headers.key\n if (ok) {\n   db.query(q)\n }\n db.query(q)\n}\ndb.query(q)",
      hit("a.ts", 4, 2),
      hit("a.ts", 6, 2)
    );
  });
  it("preserves locals across blanks and indented statements until Python dedent", () => {
    check(
      "a.py",
      "def page():\n  x=request.values['q']\n\n  if ok:\n    db.execute(x)\n  db.execute(x)\ndb.execute(x)",
      hit("a.py", 5, 2),
      hit("a.py", 6, 2)
    );
  });
  it("separates expression bodies from subsequent Kotlin statements", () => {
    check(
      "a.kts",
      'fun pair(left: String,right: String)=right\nfun show(@RequestBody x: String) {\n stmt.executeQuery(pair("a",x))\n}\nstmt.executeQuery(x)',
      hit("a.kts", 3, 2)
    );
  });
  it("reads multiple C# attributes and expression arguments", () => {
    check(
      "A.cs",
      "internal string Copy(string a, string b)=>b;\npublic void Page([FromForm] [Required] string x) {\n db.Execute(Copy(null,x));\n}",
      hit("A.cs", 3, 2)
    );
  });
  it("supports Python single-line returns and non-public Java methods with throws", () => {
    check("a.py", "def copy(x): return x\ndb.execute(copy(request.json))", hit("a.py", 2, 2));
    check(
      "A.java",
      'void send(String arg) throws A, B { stmt.execute(arg); }\nsend(request.getHeader("x"));',
      hit("A.java", 1, 2)
    );
  });
  it("binds only plain String route parameters and clears the route", () => {
    check(
      "A.java",
      "@PostMapping\npublic void page(final String key, long count, MyString other) {\n stmt.execute(key);\n stmt.execute(count);\n stmt.execute(other);\n}\nvoid next(String key) { stmt.execute(key); }",
      hit("A.java", 3, 2)
    );
  });
  it("distinguishes a module block from indented declarations", () => {
    check("a.py", "x=request.form['q']\nif ok:\n  db.execute(x)\ndb.execute(x)", hit("a.py", 3, 1), hit("a.py", 4, 1));
  });
});

describe("statement locations", () => {
  it("keeps the physical sink after a continued assignment and nested arguments", () => {
    check(
      "A.java",
      `void show(@PathVariable String key) {
 String a =
   key;
 PreparedStatement s =
   connection.prepareStatement(
      a);
 stmt.execute(a);
}`,
      hit("A.java", 5, 1),
      hit("A.java", 7, 1)
    );
  });
  it("joins a continued expression at plus and at an unmatched opening parenthesis", () => {
    check(
      "a.ts",
      "const x = req.body.x\nconst a = 'prefix' +\n  x\ndb.query(a)\ndb.query(  x\n)",
      hit("a.ts", 4, 1),
      hit("a.ts", 5, 1)
    );
  });
  it("joins a multiline call whose first argument ends in a comma", () => {
    check(
      "A.java",
      'void page(@RequestBody String arg) {\n new ProcessBuilder(shell,\n "-c", arg);\n}',
      hit("A.java", 2, 1, shell)
    );
  });
  it("keeps the final joined statement at a function boundary", () => {
    check("a.py", "def show():\n  term=request.args.get('q')\n  db.execute(\n    term\n  )", hit("a.py", 3, 2));
  });
  it("ignores comments after live code without dropping the code", () => {
    check(
      "a.js",
      "const x=req.params.id; // db.query(x)\ndb.query(x); /* db.query(x) */\nlog(x) /* db.query(x) */",
      hit("a.js", 2, 1)
    );
    check("a.py", "x=request.GET['id'] # db.execute(x)\nlog(x) # db.execute(x)\ndb.execute(x)", hit("a.py", 3, 1));
    check("a.rb", "x=params[:id] # order(x)\nputs x # order(x)\norder(x)", hit("a.rb", 3, 1));
  });
  it("skips multiline comments and docstrings including false method boundaries", () => {
    check(
      "a.py",
      `def page():
  x=request.args.get('id')
  """
  db.execute(x)
  def nested():
  """
  db.execute(x)`,
      hit("a.py", 7, 2)
    );
    check(
      "A.java",
      "void page(@RequestHeader String x) {\n /*\n stmt.execute(x);\n public void fake() {\n */\n stmt.execute(x);\n}",
      hit("A.java", 6, 1)
    );
  });
  it("does not rescan quoted calls, partial calls or commented statements", () => {
    check(
      "a.ts",
      `const x=req.body.q
// db.query(x)
log('db.query(x)')
db.query(
`
    );
  });
  it("retains separate statements after a quoted semicolon", () => {
    check("a.js", "const x = req.body.q; log(';'); db.query(x); x='ok';\ndb.query(x)", hit("a.js", 1, 1));
  });
});
describe("source and sink precision", () => {
  it.each([
    ["a.cs", "db.Execute(Request.Form [key])", "db.Execute(fakeRequest.Form[key])", "Request.Form"],
    [
      "A.java",
      'stmt.execute(request.getParameter ("k"))',
      'stmt.execute(myrequest.getHeader("k"))',
      "request.getParameter",
    ],
    ["a.cjs", "db.query(request.body.key)", "db.query(request.bodyguard)", "request.body"],
    ["a.tsx", "db.query(req.query.q)", "db.query(freq.query.q)", "req.query"],
    ["a.py", "db.execute(request.POST['x'])", "db.execute(request.POSTED['x'])", "request.POST"],
    ["b.py", "db.execute(request.get_json())", "db.execute(otherrequest.json)", "request.get_json"],
    ["a.go", 'db.Query(r.URL.Query().Get ("x"))', 'db.Query(other.URL.Query().Get("x"))', "r.URL.Query().Get"],
    ["b.go", 'db.Exec(c.PostForm ("x"))', 'db.Exec(abc.PostForm("x"))', "c.PostForm"],
    ["a.php", "$db->query($_COOKIE['x'])", "$db->query($_COOKIES['x'])", "$_COOKIE"],
    ["a.rb", "order(params[:x])", "order(myparams[:x])", "params"],
  ])("tracks the exact source label for %s", (file, good, bad, label) => {
    expect(review({ [file]: bad + "\n  " + good })).toMatchObject([
      { ...hit(file, 2, 2), evidence: expect.stringContaining("request value '" + label + "' (" + file + ":2)") },
    ]);
  });
  it("handles a decorated FastAPI route without marking unrelated decorators", () => {
    check(
      "a.py",
      "@router.patch ('/a')\nasync def show(key: str):\n  db.execute(key)\n@routerXpatch('b')\ndef other(key):\n  db.execute(key)",
      hit("a.py", 3, 2)
    );
  });
  it("uses expression boundaries when ignoring cleaners and formatter lookalikes", () => {
    check(
      "a.js",
      "const x=req.body.x\ndb.query(parseInt (x))\ndb.query(myformat(x))\ndb.query(formatValue(x))\ndb.query(format (x))",
      hit("a.js", 5, 1)
    );
  });
  it("tracks PHP short interpolation while excluding single quotes", () => {
    check(
      "p.php",
      `$key = $_REQUEST["name"];
$a = "prefix $key";
$b = 'prefix $key';
$db->query($a);
$db->query($b);`,
      hit("p.php", 4, 1)
    );
  });
  it.each(["kt", "kts"])("tracks interpolated strings and escape sequences in %s", (ext) => {
    const f = "Page." + ext;
    check(
      f,
      'fun show(@CookieValue value: String) {\n val a = "prefix $value"\n val b = "prefix \\\\$value"\n stmt.execute(a)\n stmt.execute(b)\n}',
      hit(f, 4, 1)
    );
  });
  it("requires an interpolation marker in C# and Python", () => {
    check(
      "p.cs",
      'var key=Request.Form["q"];\nvar a=$"{other} {key}";\nvar b="{key}";\ndb.Execute(a);\ndb.Execute(b);',
      hit("p.cs", 4, 1)
    );
    check("p.py", "x=request.form['q']\ndb.execute(f'{x}')\ndb.execute('{x}')", hit("p.py", 2, 1));
  });
  it("keeps ordinary template text and escaped quotes out of the variable set", () => {
    check(
      "p.js",
      'const q = req.body.data;\ndb.query(\u0060literal q\u0060);\ndb.query(\u0060prefix ${q}\u0060);\ndb.query("said \\" q");',
      hit("p.js", 3, 1)
    );
  });
  it("restricts evaluation to language builtins", () => {
    check(
      "p.py",
      "x=request.POST['x']\nobj.eval(x)\nreexec(x)\nobj.exec(x)\nexec (x)\neval(x)",
      hit("p.py", 5, 1, evaluate),
      hit("p.py", 6, 1, evaluate)
    );
    check("p.php", "$v=$_GET['v'];\n$eval($v);\nreeval($v);\neval ($v);", hit("p.php", 4, 1, evaluate));
    check(
      "p.js",
      "let x=req.query.x\nobj.eval(x)\n$eval(x)\nreeval(x)\neval (x)\nnew  Function (x)\nrenew Function(x)",
      hit("p.js", 5, 1, jsEval),
      hit("p.js", 6, 1, jsEval)
    );
    check("p.go", 'x := r.FormValue("q")\neval(x)\nexec(x)');
  });
  it("separates a shell argument array and scalar JS command", () => {
    check("p.js", "let cmd=req.body.cmd\ncp.exec([cmd])\ncp.exec (cmd)", hit("p.js", 3, 1, jsShell));
    check("p.py", "cmd=request.json\nsubprocess.run([cmd], shell=True)\nos.system(cmd)", hit("p.py", 3, 1, shell));
  });
  it("selects the executable NoSQL member without reading later properties", () => {
    check(
      "p.js",
      `let x=req.body.code
db.find({$where:x, safe:1})
db.find({ "$function" : { "body" : x, args:[] }})
db.find({ '$accumulator' : { 'merge' : x }})
db.find({$where: fixed, label:x})
db.find({$function:{body:fixed},label:x})
db.find({where:x})
db.find({$wherever:x})`,
      hit("p.js", 2, 1, mongo),
      hit("p.js", 3, 1, mongo),
      hit("p.js", 4, 1, mongo)
    );
    check("p.php", "$q=$_POST['f'];\n$db->find(['$where' => $q]);", hit("p.php", 2, 1, mongo));
    check("p.py", 'q = request.args.get("q")\ndb.find({"$where": q})', hit("p.py", 2, 1, mongo));
  });
  it("distinguishes typed aliases from comparisons and arrow expressions", () => {
    check(
      "p.ts",
      "const x: string = req.body.data\nlet y:string=x\ny == fixed\ny => fixed\ndb.query(y)\ny = 42\ndb.query(y)",
      hit("p.ts", 5, 1)
    );
    check("p.go", 'x:=r.PostFormValue("id")\ndb.Query(x)', hit("p.go", 2, 1));
  });
  it("allows self calls only when a local definition supplies a sink", () => {
    check(
      "A.java",
      "void page(@PathParam String x) {\n this.execute(x);\n super.execute(x);\n otherthis.execute(x);\n}",
      hit("A.java", 4, 1)
    );
  });
  it("resets shell flags for each class and excludes prefixed and partial flags", () => {
    check(
      "A.java",
      `class One {
 String option = windows ? "/c" : "-c";
 void show(@RequestParam String x) {
  new ProcessBuilder(s, this.option, x);
  new ProcessBuilder(s, "/c", x);
  new ProcessBuilder(s, "-cx", x);
  new ProcessBuilder(s, "-c");
  new ProcessBuilder(s);
  new ProcessBuilder(s, settings.option, x);
 }
}
class Two {
 void show(@RequestParam String x) {
  new ProcessBuilder(s, option, x);
 }
}`,
      hit("A.java", 4, 3, shell),
      hit("A.java", 5, 3, shell)
    );
  });
  it("locates a split shell construction and ignores inert string literals", () => {
    check(
      "A.java",
      'void page(@RequestBody String x) {\n var b =\n new  ProcessBuilder (s, "-c", x);\n new ProcessBuilder(s, cmd, x);\n}',
      hit("A.java", 3, 1, shell)
    );
  });
  it("limits nested expressions at twelve calls", () => {
    const wrap = (n: number) => "format(".repeat(n) + "x" + ")".repeat(n);
    check("a.js", "let x=req.body.data\ndb.query(" + wrap(12) + ")\ndb.query(" + wrap(13) + ")", hit("a.js", 2, 1));
  });
});

describe("cross-file origins and duplicate handling", () => {
  it("reports the physical caller and the distinct helper sink", () => {
    const result = review({
      "a.ts": "const x=req.query.id;\nconst out =\n   run(x);",
      "b.js": "function run(x){\n db.query(x)\n}",
    });
    expect(result).toMatchObject([
      {
        ...hit("a.ts", 3, 1),
        requestSink: { file: "b.js", line: 2 },
        evidence: expect.stringContaining("run(x); — request value"),
      },
    ]);
  });
  it("retains an originating helper's file and line when returning a request", () => {
    expect(
      review({ "a.py": "x=request.json\ndb.execute(load())", "b.py": "def load():\n  return request.GET['q']" })
    ).toMatchObject([hit("a.py", 2, 2, sql, "b.py")]);
  });
  it("keeps ambiguous receiver calls distinct from unqualified local calls", () => {
    const files = {
      "A.java": `class A {
 void store(String v) { stmt.execute(v); }
 void show(@RequestBody String x) {
  this.store(x);
  unknown.store(x);
  Remote.store(x);
 }
}`,
      "B.java": "class B {\n void store(String v) { stmt.execute(v); }\n}",
    };
    expect(review(files)).toMatchObject([hit("A.java", 2, 3)]);
  });
  it("resolves self against the local file before other files", () => {
    expect(
      review({
        "a.py": "def run(v):\n db.execute(v)\ndef page():\n self.run(request.json)",
        "b.py": "def run(v):\n log(v)",
      })
    ).toMatchObject([hit("a.py", 2, 4)]);
  });
  it("rejects duplicate local definitions and duplicate typed owners", () => {
    expect(
      review({
        "a.java":
          "void run(String s) { stmt.execute(s); }\nvoid run(int x) { log(x); }\nvoid page(@RequestParam String x) { run(x); }",
      })
    ).toEqual([]);
    const files = {
      "A.java": "class A {\n Service api;\n void show(@RequestParam String x) { api.run(x); }\n}",
      "One.java": "class Service {\n void run(String s) { stmt.execute(s); }\n}",
    };
    expect(review({ ...files, "Two.java": files["One.java"] })).toEqual([]);
  });
  it("reports a single sink for two distinct request origins", () => {
    const out = review({ "a.py": "a=request.json\nb=request.form['q']\ndb.execute(a+b)" });
    expect(out).toMatchObject([hit("a.py", 3, 1)]);
  });
  it("keeps the shortest path when the same source flows twice", () => {
    for (const expr of ["copy(x)+x", "x+copy(x)"]) {
      const findings = review({ "a.js": "function copy(v){ return v; }\nlet x=req.query.id\ndb.query(" + expr + ")" });
      expect(findings).toMatchObject([hit("a.js", 3, 2)]);
      expect(findings[0]!.evidence).not.toContain("copy()");
    }
  });
  it("reports only registered language-specific rules and uses their advice", () => {
    const files = { "a.py": "db.execute(request.json)" };
    const meta = { id: sql, title: "Bind parameters", recommendation: "Use bound values", extensions: [".py"] };
    const other = { ...meta, title: "Different driver", extensions: [".go"] };
    expect(review(files, { catalog: [other] })).toEqual([]);
    expect(review(files, { catalog: [other, meta] })).toMatchObject([
      { ...hit("a.py", 1, 1), title: meta.title, recommendation: meta.recommendation },
    ]);
  });
  it("deduplicates suppressions by file, line and rule independently", () => {
    const disabled: InlineSuppressionRecord = {
      file: "a.js",
      line: 2,
      ruleId: jsEval,
      type: "next-line",
      reason: "test",
    };
    const files = { "a.js": "const x=req.body.code\neval(x)" };
    for (const prior of [
      { ...disabled, file: "b.js" },
      { ...disabled, line: 3 },
      { ...disabled, ruleId: jsShell },
      disabled,
    ]) {
      const other = { ...disabled, line: 9 };
      const suppressions = [other, prior];
      expect(review(files, { disabled: [disabled], suppressions })).toEqual([]);
      expect(suppressions).toEqual(prior === disabled ? [other, prior] : [other, prior, disabled]);
    }
  });
  it("updates only the matching JS finding without duplicating it", () => {
    const files = { "a.js": "let x=req.body.code\neval(x)" };
    const original: ReviewFinding = {
      file: "a.js",
      line: 2,
      ruleId: jsEval,
      severity: "medium",
      confidence: "low",
      title: "Existing",
      evidence: "Old",
      recommendation: "Static",
    };
    const before = [
      { ...original, line: 1 },
      { ...original, file: "b.js" },
      { ...original, ruleId: jsShell },
    ];
    expect(review(files, { findings: [...before.map((f) => ({ ...f })), original] })).toMatchObject([
      ...before,
      hit("a.js", 2, 1, jsEval),
    ]);
  });
  it("preserves unrelated Rails advisories at adjacent locations", () => {
    const fragment: ReviewFinding = {
      file: "a.rb",
      line: 2,
      ruleId: "ANVIL-R013",
      severity: "medium",
      confidence: "low",
      title: "Fragment",
      evidence: "Order",
      recommendation: "Bind",
    };
    const keep = [
      { ...fragment, line: 3 },
      { ...fragment, file: "other.rb" },
      { ...fragment, ruleId: "ANVIL-R003" },
    ];
    expect(review({ "a.rb": 'x=params[:q]\nReport.order("#{x}")' }, { findings: [...keep, fragment] })).toMatchObject([
      ...keep,
      hit("a.rb", 2, 1),
    ]);
  });
});

describe("scope and component edge cases", () => {
  it.each([
    "  scope  :by_name , -> ( key , field = nil ) { order(field) }",
    " scope :by_name, lambda  { |key, field| order(field) }",
  ])("resolves %s", (header) => {
    check("a.rb", header + "\nItem.by_name(1, params[:q])", hit("a.rb", 1, 2));
  });
  it("keeps a bare call in its own class and distinguishes a symbol", () => {
    const results = review({
      "a.rb": `class First
  def  columns
    params[:cols]
  end
  def show
    order(columns)
    order(:columns)
  end
end
class Second
 def columns
   "fixed"
 end
 def show
   order(columns)
 end
end`,
    });
    expect(results).toMatchObject([{ ...hit("a.rb", 6, 3), evidence: expect.stringContaining("show() → columns()") }]);
  });
  it("ignores a parameterized scope when passed no arguments", () => {
    check(
      "a.rb",
      "def show\n x=params[:q]\n order()\n order(:x)\n Report.select { |v| v }\n order(x)\nend\norder(x)",
      hit("a.rb", 6, 2)
    );
  });
  it("skips empty and malformed expressions without consuming another sink", () => {
    check("a.py", "x=request.json\ndb.execute()\ndb.execute(x)\ndb.execute(", hit("a.py", 3, 1));
  });
  it("accepts a method with its opening brace on the next line only for access-qualified headers", () => {
    check("a.php", "public function send($q)\n{\n $db->query($q);\n}\nsend($_GET['q']);", hit("a.php", 3, 5));
    check("a.js", "function read(x)\n{\n log(x)\n}\ndb.query(read(req.query.x))");
  });
  it("keeps Python annotations in class scope across comments and blank lines", () => {
    check(
      "m.py",
      `@dataclasses.dataclass(frozen=True)
class Pair :
# documentation

  a : str
  b: str
next: str
p=Pair("ok", request.json)
db.execute(p.a)
db.execute(p.b)`,
      hit("m.py", 10, 8)
    );
  });
  it("merges ambiguous class names instead of guessing a field", () => {
    const pair = "class Pair(NamedTuple):\n  a: str\n  b: str";
    expect(
      review({ "a.py": pair, "b.py": pair, "c.py": "p=Pair(request.json,'fixed')\ndb.execute(p.b)" })
    ).toMatchObject([hit("c.py", 2, 1)]);
  });
  it("tracks a scalar request property even when its name matches a record component", () => {
    check("p.py", "class Pair(NamedTuple):\n  text: str\nx=request.json\ndb.execute(x.text)", hit("p.py", 4, 3));
  });
  it("rejects ordinary Python classes and near-miss annotations", () => {
    check(
      "p.py",
      "class Pair(NotNamedTuple):\n a: str\n@dataclassExtra\nclass Other:\n a: str\ndb.execute(Pair(request.json))\ndb.execute(Other(request.json))"
    );
  });
  it("supports multiline record structs and generic fields", () => {
    check(
      "p.cs",
      `record struct Pair (
 Dictionary<string,int> Tags,
 string Name = "anon");
var p=new Pair(null, Request.Query["q"]);
db.Execute(p.Tags);
db.Execute(p.Name);`,
      hit("p.cs", 6, 4)
    );
  });
  it("does not treat quoted declarations or block comments as records", () => {
    check(
      "A.java",
      `String note = "record Fake(String a) {}";
/*
record Comment(String x) {}
*/
void page(@RequestBody String x) {
 stmt.execute(new Fake(x));
 stmt.execute(new Comment(x));
}
record Incomplete(`
    );
  });
  it("keeps positional Kotlin constructor slots that have no property", () => {
    check(
      "p.kt",
      `class Wrapper(seed: Int, val name: String)
data class Pair(var a: String, val b: String)
fun page(@RequestParam x: String) {
 val p=Pair("safe",x)
 stmt.execute(p.a)
 stmt.execute(p.b)
 stmt.execute(Wrapper(0,x))
}`,
      hit("p.kt", 6, 3),
      hit("p.kt", 7, 3)
    );
  });
  it("keeps a varargs record as a whole", () => {
    check(
      "A.java",
      "record Unit(String... labels) {}\nvoid page(@RequestParam String x) { stmt.execute(new Unit(x)); }",
      hit("A.java", 2, 2)
    );
  });
  it("uses only known field names for named arguments", () => {
    check(
      "p.py",
      "class Box(NamedTuple):\n  first: str\n  last: str\nb=Box(last = request.GET['q'], first='ok')\ndb.execute(b.first)\ndb.execute(b.last)",
      hit("p.py", 6, 4)
    );
  });
});
it("preserves later positions in a partially edited record", () => {
  check(
    "A.java",
    "record Item(String[], String name) {}\nvoid page(@RequestBody String x) {\n Item p=new Item(null,x);\n stmt.execute(p.name);\n}",
    hit("A.java", 4, 2)
  );
});

describe("compact syntax and scope isolation", () => {
  it.each(["scope :filter,->(v){order(v)}", "scope :filter,lambda {|v|order(v)}"])("reads %s", (header) => {
    check("a.rb", header + "\nItem.filter(params[:id])", hit("a.rb", 1, 2));
  });
  it("does not treat commented scopes or other objects' params as local sources", () => {
    check(
      "a.rb",
      "x=params[:key]\n# scope :pick, ->(v) { order(v) }\nItem.pick(x)\norder(user.params[:q])\norder(paramsExtra)\norder(:params)"
    );
  });
  it("handles a spaced export and a compact async expression", () => {
    check("a.ts", "export  const copy=async(v)=>v\nlet  key=req.query.id\ndb.query(copy(key))", hit("a.ts", 3, 2));
  });
  it("retains a route across whitespace and annotated arguments", () => {
    check(
      "A.java",
      '@PostMapping\npublic void send( @RequestParam(value="x")   final  String   key, @CookieValue("j") String tag ) {\n stmt.execute(key);\n stmt.execute(tag);\n}',
      hit("A.java", 3, 2),
      hit("A.java", 4, 2)
    );
  });
  it("does not bind fields from an unrelated NoSQL member", () => {
    check(
      "a.ts",
      `const body=req.body.code
const merge=req.query.fn
db.find({$function:{body: fixed, args:[body]}})
db.find({"$accumulator": { "merge": fixed, init: merge }})
db.find({$function:{body: merge}})`,
      hit("a.ts", 5, 2, mongo)
    );
  });
  it("keeps a scope's result separate from following top-level statements", () => {
    check("a.rb", "scope :pick, ->(key) { order(key) }\norder(key)\nItem.pick(params[:q])", hit("a.rb", 1, 3));
  });
  it("chooses a local unqualified call but skips an ambiguous object call", () => {
    const files = {
      "a.py": "def save(x):\n db.execute(x)\nother.save(request.GET['q'])\nsave(request.POST['q'])",
      "b.py": "def save(x):\n log(x)",
    };
    expect(review(files)).toMatchObject([hit("a.py", 2, 4)]);
  });
  it("ends propagation after eight combined path entries", () => {
    const calls = (n: number) => Array<string>(n).fill("x=copy(x)").join("\n");
    check(
      "a.py",
      "def copy(v): return v\nx=request.json\n" + calls(7) + "\ndb.execute(x)\nx=copy(x)\ndb.execute(x)",
      hit("a.py", 10, 2)
    );
  });
});
