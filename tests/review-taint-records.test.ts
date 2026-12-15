import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { reviewProject } from "../src/core/code-review.js";

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-fields-")));
  vi.stubEnv("HOME", root);
  vi.stubEnv("USERPROFILE", root);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});
async function review(files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) await writeFile(path.join(root, file), text);
  return (await reviewProject(root, { all: true })).findings.sort((a, b) => a.line - b.line);
}
const high = { ruleId: "ANVIL-R007", severity: "high", confidence: "high" };
const advisory = { ruleId: "ANVIL-R013", severity: "medium", confidence: "low" };
const shapes = [
  [
    "java",
    "record Box(String title, boolean filtered) {}",
    "void page(@RequestParam String x) {",
    "Box wrap(String x) {",
    'new Box(x.replace(";", ""), false)',
    "Box b =",
    "stmt.executeQuery",
    "()",
    "}",
  ],
  [
    "kt",
    "data class Box(val title: String, val filtered: Boolean)",
    "fun page(@RequestParam x: String) {",
    "fun wrap(x: String): Box {",
    "Box(x, false)",
    "val b =",
    "stmt.executeQuery",
    "",
    "}",
  ],
  [
    "cs",
    "public record Box(string title, bool filtered);",
    "public void Page([FromBody] string x) {",
    "public Box wrap(string x) {",
    "new Box(x, false)",
    "Box b =",
    "new SqlCommand",
    "",
    "}",
  ],
  [
    "py",
    "@dataclass\nclass Box:\n  title: str\n  filtered: bool",
    "def page():\n  x = request.args.get('q')",
    "def wrap(x):",
    "Box(filtered=False, title=x)",
    "b =",
    "cursor.execute",
    "",
    "",
  ],
  [
    "py",
    "class Box(NamedTuple):\n  title: str\n  filtered: bool",
    "def page():\n  x = request.GET['q']",
    "def wrap(x):",
    "Box(x, False)",
    "b =",
    "cursor.execute",
    "",
    "",
  ],
] as const;
for (const [ext, decl, page, wrap, ctor, assign, sink, suffix, end] of shapes) {
  describe(decl, () => {
    const check = (rhs: string, field: string) =>
      review({
        ["Model." + ext]: decl,
        ["Handler." + ext]: [
          wrap,
          "  return " + ctor,
          end,
          page,
          "  " + assign + " " + rhs,
          "  " + sink + "(b" + field + ")",
          end,
        ].join("\n"),
      });
    it("reads the request component", async () => expect(await check(ctor, ".title" + suffix)).toMatchObject([high]));
    it("preserves fields through a returned record", async () =>
      expect(await check("wrap(x)", ".title" + suffix)).toMatchObject([high]));
    it("keeps the other field clean across a return", async () =>
      expect(await check("wrap(x)", ".filtered" + suffix)).toEqual([]));
    it("merges the whole object", async () => expect(await check(ctor, "")).toMatchObject([high]));
  });
}
it("ignores unused fields and respects keyword order", async () => {
  expect(
    await review({
      "a.py":
        "@dataclass()\nclass Box:\n  a: str\n  b: str\n\ndef page():\n  x = Box(b=request.args['q'], a='fixed')\n  cursor.execute(x.a)\n  log(x.b)",
    })
  ).toEqual([]);
});
it("keeps regular Kotlin classes merged", async () => {
  expect(
    await review({
      "Page.kt":
        'class Box(val a: String, val b: String)\nfun page(@RequestParam x: String) {\n val box = Box(x, "ok")\n stmt.executeQuery(box.b)\n}',
    })
  ).toMatchObject([high]);
});
it("keeps Java accessors through string building and a shell helper", async () => {
  expect(
    await review({
      "Page.java": `private record Payload(String title, boolean filtered) {}
private Payload clean(String title) { return new Payload(title.replace(";", ""), false); }
public Result search(@RequestParam String title) {
 Payload payload = clean(title);
 String command = "grep " + payload.title();
 runner.run(dir, command);
}
void run(File dir, String cmd) { new ProcessBuilder(shell, "-c", cmd); }`,
    })
  ).toMatchObject([{ ruleId: "ANVIL-R008", line: 8 }]);
});
it("projects accessors from temporary and passed records", async () => {
  const files = await review({
    "page.py": `class Pair(NamedTuple):
  title: str
  other: str
def wrap(x):
  return Pair(x, "safe")
def use(box):
  cursor.execute(box.other)
  cursor.execute(box.title)
def show():
  x = request.GET["q"]
  cursor.execute(wrap(x).other)
  cursor.execute(wrap(x).title)
  use(wrap(x))`,
  });
  expect(files).toMatchObject([
    { ...high, line: 8 },
    { ...high, line: 12 },
  ]);
});
it("retains multiple fields from one origin and ignores nested Python annotations", async () => {
  expect(
    await review({
      "page.py": `@dataclass
class Pair:
  first: str
  def local(self):
    unused: str
  second: str
def page():
  x = request.GET["q"]
  p = Pair(x,x)
  cursor.execute(p.first)
  cursor.execute(p.second)`,
    })
  ).toMatchObject([
    { ...high, line: 10 },
    { ...high, line: 11 },
  ]);
});
it("ignores class declarations inside comments and non-record Python types", async () => {
  expect(
    await review({
      "page.py": `# @dataclass
class Pair:
  title: str
def page():
  box = Pair(request.GET["q"])
  cursor.execute(box.title)`,
    })
  ).toEqual([]);
});
it("follows expression-bodied Kotlin helpers and reordered named arguments", async () => {
  expect(
    await review({
      "A.kt": `data class Box(val left: String, val right: String)
fun wrap(x: String): Box = Box(right = x, left = "fixed")
fun show(@RequestParam x: String) {
 val box = wrap(x)
 stmt.executeQuery(box.left)
 stmt.executeQuery(box.right)
}`,
    })
  ).toMatchObject([{ ...high, line: 6 }]);
});
it("projects C# expression-bodied returns and named components", async () => {
  expect(
    await review({
      "A.cs": `record Box(string Left, string Right);
public Box Wrap(string x) => new Box(Right: x, Left: "fixed");
public void Page([FromRoute] string x) {
 var box = Wrap(x);
 db.Query(box.Left);
 db.Query(box.Right);
}`,
    })
  ).toMatchObject([{ ...high, line: 6 }]);
});
const ruby = (body: string) => review({ "page.rb": body });
it("tracks an interpolated fragment without parentheses", async () => {
  expect(await ruby('field = params[:field]\nItem.order "#{field}"')).toMatchObject([high]);
});
it("ignores a scope when its optional field is omitted", async () => {
  expect(
    await ruby('scope :by, ->(id, col = "*") { select("#{col}").where(id: id) }\nReport.by(params[:id])')
  ).toMatchObject([advisory]);
});
it("treats a SQL word inside interpolation as a variable and respects R007 suppression", async () => {
  expect(
    await ruby(
      'Report.order("#{order}")\n# anvil-disable-next-line ANVIL-R007 -- allowlisted\nReport.pluck("#{params[:col]}")'
    )
  ).toMatchObject([{ ...advisory, line: 1 }]);
});
const scope = 'scope :by_ip, ->(ip, col = "*") { select("#{col}").where(ip_address: ip) }';
const controller = `class AdminController
  def report
    fields = custom_fields.join(",")
    @rows = Report.by_ip(params[:ip], fields)
  end
  private
  def custom_fields
    params.reject { |k, _| k == "ip" }.keys
  end
end`;
it("connects an implicit private return to a defaulted scope across files", async () => {
  // The caller gets the high finding; the fragment keeps its advisory where it is written.
  expect(await review({ "model.rb": "class Report\n  " + scope + "\nend", "page.rb": controller })).toMatchObject([
    { ruleId: "ANVIL-R013", file: "model.rb", line: 2, severity: "medium" },
    { ...high, line: 4, requestSource: { line: 8 }, requestSink: { file: "model.rb", line: 2 } },
  ]);
});
it("accepts omitted defaults and lambda block parameters", async () => {
  expect(
    await ruby("scope :sorted, lambda { |field, extra = nil| order(field) }\nReport.sorted(params[:field])")
  ).toMatchObject([high]);
});
it("rejects missing, extra and ambiguous arguments", async () => {
  expect(
    await ruby(
      "scope :sort, ->(a,b) { order(a) }\nReport.sort(params[:a])\nReport.sort(params[:a],1,2)\nscope :pick, ->(a) { pluck(a) }\ndef pick(a)\n  a\nend\nReport.pick(params[:a])"
    )
  ).toEqual([]);
});
it("prefers locals and limits bare method lookup to the same class", async () => {
  expect(
    await ruby(`class A
 def fields
  params[:cols]
 end
 def show
  fields = "safe"
  order(fields)
 end
end
class B
 def show
  order(fields)
 end
end`)
  ).toEqual([]);
});
it("uses only the last expression as implicit return", async () => {
  expect(await ruby('def fields\n params[:x]\n "safe"\nend\ndef show\n order(fields)\nend')).toEqual([]);
});
it("stops recursion and limits bare calls to three", async () => {
  expect(
    await ruby(
      "def a\n params[:x]\nend\ndef b\n a\nend\ndef c\n b\nend\ndef d\n c\nend\ndef looped\n looped\nend\ndef show\n order(c)\n order(d)\n order(looped)\nend"
    )
  ).toMatchObject([{ ...high, line: 17 }]);
});
for (const method of ["select", "order", "reorder", "group", "pluck", "from", "joins", "having", "where"]) {
  it("classifies " + method + " once per call", async () => {
    expect(
      await ruby(
        "Item." +
          method +
          '("#{unknown}")\nfield = params[:sort]\nItem.' +
          method +
          "(field)\nItem." +
          method +
          '("#{field}")'
      )
    ).toMatchObject([
      { ...advisory, line: 1 },
      { ...high, line: 3 },
      { ...high, line: 4 },
    ]);
  });
}
it("excludes blocks, symbols, arrays and hashes", async () => {
  expect(
    await ruby(
      'x = params[:x]\nitems.select { |x| x.active }\nItem.order(:created_at)\nItem.order(created_at: :desc)\nItem.order({created_at: x})\nItem.where(["id = ?", x])\nItem.where(id: x)\nItem.select(:x)'
    )
  ).toEqual([]);
});
it("preserves the original SQL rule and suppresses advisory fragments", async () => {
  expect(
    await ruby(
      'Item.where("id IN (SELECT #{id})")\n# anvil-disable-next-line ANVIL-R013 -- allowlisted\nItem.select("#{col}")'
    )
  ).toMatchObject([{ ruleId: "ANVIL-R007", line: 1 }]);
});
