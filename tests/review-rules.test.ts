import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { reviewProject } from "../src/core/code-review.js";
import {
  blankQuotedStrings,
  isTestOrExamplePath,
  LANGUAGE_RULES,
  multilineStringLines,
} from "../src/core/review-rules.js";

let root: string | undefined;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  root = undefined;
});

/** Review one file and return "RULE severity" for each finding on each line. */
async function review(file: string, source: string): Promise<string[]> {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-rules-")));
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), source);
  const report = await reviewProject(root, { all: true });
  await rm(root, { recursive: true, force: true });
  root = undefined;
  return report.findings.map((finding) => `${finding.line} ${finding.ruleId} ${finding.severity}`);
}

// Labeled before measuring the request and Rust rules. Keep these independent of the implementation fixtures.
describe("destination controls", () => {
  it.each([
    ["lib.rs", 'jobs.execute(format!("job-{}", id));'],
    ["lib.rs", 'let command = format!("log");\nCommand::new("bash").arg("-c").arg(command);'],
    ["lib.rs", '#[cfg(test)] mod smoke { fn f() { db.query(format!("SELECT {}", id)); } }'],
    ["lib.rs", 'let mut q = String::from("SELECT ");\nq.push_str("1");\ndb.prepare(&q);'],
    ["app.py", 'name = request.args["n"]\nopen("report.txt", "w").write(name)'],
    ["app.py", "yaml.load(request.data, yaml.CSafeLoader)"],
    ["app.js", 'https.get({hostname:"api.example.org",path:req.query.p})'],
    ["app.js", 'fetch("https://example.org", {body:req.body.data})'],
    ["app.js", 'const id=req.params.id;\nfetch("https://example.org" + "/users/" + id)'],
    ["app.js", "const p=path.resolve(base,req.query.p);\nif (p.startsWith(base + path.sep)) { fs.readFileSync(p); }"],
    ["app.js", 'res.setHeader("Content-Type","application/json");\nres.end(req.body.json)'],
    ["app.php", "header('Content-Type: text/plain');\necho $_GET['name'];"],
    ["app.go", 'http.ServeFile(w,r,filepath.Base(r.FormValue("p")))'],
    ["app.rb", 'File.write("note", params[:text])'],
    ["App.java", "new ObjectInputStream(local).readObject();\nlog(q.getInputStream());"],
  ])("safe %s %s", async (file, source) => expect(await review(file, source)).toEqual([]));
  it.each([
    ["app.js", "fs.createReadStream(req.query.file)", 14],
    ["app.py", "Path(request.args['p']).read_text()", 14],
    ["app.go", 'http.ServeFile(w,r,r.FormValue("p"))', 14],
    ["app.js", "https.get({hostname:req.query.host,path:'/index'})", 15],
    ["app.py", "url=request.args['dest']\nrequests.post(url)", 15],
    ["app.go", 'http.Get(r.FormValue("url"))', 15],
    ["app.js", "res.status(200).send(req.params.html)", 16],
    ["app.php", "print $_GET['name'];", 16],
    ["app.py", "return HTMLResponse(request.args['name'])", 16],
  ] as const)("request %s %s", async (file, source, id) =>
    expect(await review(file, source)).toEqual([expect.stringContaining("ANVIL-R0" + id + " high")])
  );
});

describe("Rust production code", () => {
  it("checks built statements, shell commands and TLS settings at the call", async () => {
    expect(
      await review(
        "src/lib.rs",
        [
          "fn run() {",
          'sqlx::query(&format!("SELECT a FROM t WHERE b = {}", x));',
          'let q = "SELECT a FROM t WHERE b = \'".to_owned() + &name;',
          "db.prepare(&q);",
          'let mut s = String::from("SELECT a FROM t WHERE b=");',
          "s.push_str(x);",
          "db.execute(s.as_str(), []);",
          'Command::new("sh").arg("-c").arg(format!("run {name}"));',
          "client.danger_accept_invalid_certs(true);",
          "}",
        ].join("\n")
      )
    ).toEqual([
      "2 ANVIL-R007 high",
      "4 ANVIL-R007 high",
      "7 ANVIL-R007 high",
      "8 ANVIL-R008 high",
      "9 ANVIL-R011 high",
    ]);
  });
  it.each([
    ["bash", "-c"],
    ["cmd", "/C"],
    ["powershell", "-Command"],
  ])("recognizes %s across lines", async (name, flag) => {
    expect(
      await review("main.rs", 'Command::new("' + name + '")\n.arg("' + flag + '")\n.arg(format!("run {}",x));')
    ).toEqual(["1 ANVIL-R008 high"]);
  });
  it("ignores constants, parameters, comments, test modules and test paths", async () => {
    const danger = "client.danger_accept_invalid_certs(true);";
    expect(await review("tests/io.rs", danger)).toEqual([]);
    expect(
      await review(
        "src/main.rs",
        [
          'sqlx::query!("SELECT $1", x);',
          'sqlx::query("SELECT $1").bind(x);',
          'Command::new("git").arg(x);',
          'Command::new("sh").arg("-c").arg("date");',
          "// " + danger,
          "#[cfg(test)]",
          "mod tests { fn nested() { " + danger + " } }",
          danger,
        ].join("\n")
      )
    ).toEqual(["8 ANVIL-R011 high"]);
  });
});

describe("language rules: unsafe shapes are found", () => {
  const cases: Array<[string, string, string[]]> = [
    ["app.py", 'cur.execute(f"SELECT * FROM users WHERE id = {uid}")\n', ["1 ANVIL-R007 high"]],
    ["app.py", "cur.execute(\"SELECT * FROM t WHERE name = '%s'\" % name)\n", ["1 ANVIL-R007 high"]],
    ["app.py", "q = f\"SELECT * FROM users WHERE name='{name}'\"\n", ["1 ANVIL-R007 medium"]],
    ["app.py", 'subprocess.run(f"ls {path}", shell=True)\n', ["1 ANVIL-R008 high"]],
    ["app.py", 'os.system("rm -rf " + folder)\n', ["1 ANVIL-R008 high"]],
    ["app.py", "result = eval(request.args['expr'])\n", ["1 ANVIL-R009 high"]],
    ["app.py", "requests.get(url, verify=False)\n", ["1 ANVIL-R011 high"]],
    ["app.py", "data = yaml.load(text, Loader=yaml.Loader)\n", ["1 ANVIL-R010 medium"]],
    ["main.go", 'rows, _ := db.Query("SELECT * FROM t WHERE id = " + id)\n', ["1 ANVIL-R007 high"]],
    ["main.go", 'exec.Command("sh", "-c", "ls "+dir).Run()\n', ["1 ANVIL-R008 high"]],
    ["main.go", "cfg := &tls.Config{InsecureSkipVerify: true}\n", ["1 ANVIL-R011 high"]],
    ["App.java", 'st.executeQuery("SELECT * FROM t WHERE id = " + id);\n', ["1 ANVIL-R007 high"]],
    ["App.java", 'Runtime.getRuntime().exec("ping " + host);\n', ["1 ANVIL-R008 high"]],
    ["Repo.kt", 'st.executeQuery("SELECT * FROM t WHERE id = $id")\n', ["1 ANVIL-R007 high"]],
    ["Db.cs", 'var c = new SqlCommand("SELECT * FROM t WHERE id = " + id, conn);\n', ["1 ANVIL-R007 high"]],
    ["Db.cs", "var f = new BinaryFormatter();\n", ["1 ANVIL-R010 high"]],
    ["users.rb", "User.where(\"name = '#{params[:name]}'\")\n", ["1 ANVIL-R007 high"]],
    ["run.rb", 'system("convert #{file} out.png")\n', ["1 ANVIL-R008 high"]],
    ["run.rb", "out = `git log #{branch}`\n", ["1 ANVIL-R008 high"]],
    ["q.php", '<?php $r = mysqli_query($c, "SELECT * FROM t WHERE id = $id");\n', ["1 ANVIL-R007 high"]],
    ["q.php", "<?php shell_exec('ping ' . $host);\n", ["1 ANVIL-R008 high"]],
    ["q.php", "<?php $o = unserialize($_COOKIE['cart']);\n", ["1 ANVIL-R010 high"]],
    ["db.ts", "await db.query(`SELECT * FROM users WHERE id = ${id}`);\n", ["1 ANVIL-R007 high"]],
    ["agent.js", "const agent = new https.Agent({ rejectUnauthorized: false });\n", ["1 ANVIL-R011 high"]],
  ];
  it.each(cases)("%s: %s", async (file, source, expected) => {
    expect(await review(file, source)).toEqual(expected);
  });
});

describe("language rules: safe forms and non-code are not flagged", () => {
  const safe: Array<[string, string]> = [
    ["app.py", 'cur.execute("SELECT * FROM users WHERE id = %s", (uid,))\n'],
    ["app.py", 'subprocess.run(["ls", path])\n'],
    ["app.py", 'subprocess.run(f"ls {path}", shell=False)\n'],
    ["app.py", 'value = eval("1 + 1")\n'],
    ["app.py", "data = yaml.load(text, Loader=yaml.SafeLoader)\n"],
    ["app.py", '# cur.execute(f"SELECT * FROM t WHERE id = {x}")\n'],
    [
      "app.py",
      'def f():\n    """\n    Example: cur.execute(f"SELECT * FROM t WHERE id = {x}")\n    """\n    return 1\n',
    ],
    ["app.py", 'log.info(f"Please select a file from {folder}")\n'],
    ["main.go", 'rows, _ := db.Query("SELECT * FROM t WHERE id = $1", id)\n'],
    ["main.go", 'exec.Command("git", "log", branch).Run()\n'],
    ["App.java", 'PreparedStatement p = c.prepareStatement("SELECT * FROM t WHERE id = ?");\n'],
    ["Db.cs", 'var c = new SqlCommand("SELECT * FROM t WHERE id = @id", conn);\n'],
    ["users.rb", 'User.where("name = ?", params[:name])\n'],
    ["msg.rb", 'warn "Run `bundle update #{name}` first."\n'],
    ["msg.rb", "def message\n  <<~MSG\n    Try `bundle update #{name}`.\n  MSG\nend\n"],
    ["q.php", '<?php $s = $pdo->prepare("SELECT * FROM t WHERE id = :id");\n'],
    ["db.ts", "await db.query(sql`SELECT * FROM users WHERE id = ${id}`);\n"],
    ["tests/test_app.py", 'cur.execute(f"SELECT * FROM t WHERE id = {x}")\n'],
    ["src/app_test.go", "cfg := &tls.Config{InsecureSkipVerify: true}\n"],
    ["examples/demo.rb", 'system("ls #{dir}")\n'],
  ];
  it.each(safe)("%s: %s", async (file, source) => {
    expect(await review(file, source)).toEqual([]);
  });

  it("takes exec( in a regular expression for text, and a call for a call", async () => {
    expect(await review("a.js", "const OPTION = /^--exec(?:-batch)?$/;\n")).toEqual([]);
    expect(await review("a.js", "exec(command);\n")).toEqual(["1 ANVIL-R002 medium"]);
  });
  it("a # anvil-disable-next-line comment with a reason suppresses a Python finding", async () => {
    const source =
      '# anvil-disable-next-line ANVIL-R008 -- fixed command, value is an enum\nos.system("svc " + mode)\n';
    expect(await review("ops.py", source)).toEqual([]);
  });
});

describe("helpers", () => {
  it("blankQuotedStrings keeps length and removes only literals", () => {
    expect(blankQuotedStrings('warn "a `b`" + `c`')).toBe("warn         + `c`");
  });

  it("multilineStringLines finds heredocs and docstrings, not code after them", () => {
    expect([...multilineStringLines(".rb", ["x = <<~EOS", "  body", "EOS", "code"])]).toEqual([1]);
    expect([...multilineStringLines(".py", ['"""', "doc", '"""', "code", 'x = """inline"""'])]).toEqual([0, 1, 2]);
    expect([...multilineStringLines(".php", ["$a = <<<EOT", "text", "EOT;", "code"])]).toEqual([1]);
  });

  it("isTestOrExamplePath covers common test layouts", () => {
    for (const file of [
      "tests/x.py",
      "pkg/x_test.go",
      "spec/a_spec.rb",
      "src/FooTest.java",
      "a.test.ts",
      "examples/a.php",
    ]) {
      expect(isTestOrExamplePath(file)).toBe(true);
    }
    expect(isTestOrExamplePath("src/contest.py")).toBe(false);
    expect(isTestOrExamplePath("app/latest.go")).toBe(false);
  });
});

describe("ANVIL-R012 NoSQL $where built from values", () => {
  const r012 = (ext: string, line: string) =>
    LANGUAGE_RULES.some((rule) => rule.id === "ANVIL-R012" && rule.extensions.includes(ext) && rule.pattern.test(line));
  it("flags $where and $function JavaScript built from values", () => {
    expect(r012(".js", "    $where: `this.userId == ${parsedUserId} && this.stocks > '${threshold}'`")).toBe(true);
    expect(r012(".ts", '  const q = { $where: "this.owner == \'" + user + "\'" };')).toBe(true);
    expect(r012(".js", "  db.find({ $function: { body: `function() { return this.x > ${n} }` } })")).toBe(true);
    expect(r012(".py", '    db.users.find({"$where": f"this.age > {age}"})')).toBe(true);
    expect(r012(".py", '    db.users.find({"$where": "this.age > %s" % age})')).toBe(true);
    expect(r012(".php", "  $c->find(['$where' => \"this.name == '$name'\"]);")).toBe(true);
  });
  it("leaves constant $where and normal query operators alone", () => {
    expect(r012(".js", '  { $where: "this.a > this.b" }')).toBe(false);
    expect(r012(".js", "  { stocks: { $gt: threshold } }")).toBe(false);
    expect(r012(".py", '    db.users.find({"age": {"$gt": age}})')).toBe(false);
    expect(r012(".py", '    db.users.find({"$where": "this.a > this.b"})')).toBe(false);
  });
});

describe("blockCommentLines", () => {
  it("marks lines inside /* */ blocks but not code around them", async () => {
    const { blockCommentLines } = await import("../src/core/review-rules.js");
    const lines = [
      "const a = 1; /* start",
      "  return { $where: `x == ${y}` };",
      "end */ const b = 2;",
      "/*",
      " old code",
      " */",
      'const glob = "src/**/*.ts";',
      "run(glob);",
    ];
    expect([...blockCommentLines(".js", lines)]).toEqual([1, 4, 5]);
    expect(blockCommentLines(".py", lines).size).toBe(0);
  });
});
