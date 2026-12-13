import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { reviewProject } from "../src/core/code-review.js";
import { evaluateGate } from "../src/core/policy-engine.js";

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-flow-")));
  vi.stubEnv("HOME", root);
  vi.stubEnv("USERPROFILE", root);
  vi.stubEnv("GIT_CONFIG_GLOBAL", path.join(root, "empty"));
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

const cases = [
  [
    "py",
    "q = ",
    'f"SELECT * FROM items WHERE id={value}"',
    "cursor.execute(q)",
    '"git log {}".format(value)',
    "subprocess.run(q, shell=True)",
    "def next_job():",
  ],
  [
    "go",
    "q := ",
    'fmt.Sprintf("DELETE FROM items WHERE id=%s", value)',
    "db.Exec(q)",
    'fmt.Sprintf("git log %s", value)',
    'exec.Command("sh", "-c", q)',
    "func nextJob() {",
  ],
  [
    "java",
    "String q = ",
    'String.format("SELECT * FROM items WHERE id=%s", value)',
    "stmt.executeQuery(q)",
    '"git log " + value',
    "Runtime.getRuntime().exec(q)",
    "public void nextJob() {",
  ],
  [
    "kt",
    "val q = ",
    '"SELECT * FROM items WHERE id=$value"',
    "db.createQuery(q)",
    '"git log $value"',
    "Runtime.getRuntime().exec(q)",
    "fun nextJob() {",
  ],
  [
    "cs",
    "var q = ",
    '$"SELECT * FROM items WHERE id={value}"',
    "new SqlCommand(q, conn)",
    '$"git log {value}"',
    'Process.Start("bash", q)',
    "private void NextJob() {",
  ],
  [
    "rb",
    "q = ",
    '"SELECT * FROM items WHERE id=#{value}"',
    "Item.find_by_sql(q)",
    '"git log #{value}"',
    "system(q)",
    "def next_job",
  ],
  [
    "php",
    "$q = ",
    '"SELECT * FROM items WHERE id=$value"',
    "mysqli_query($c, $q)",
    '"git log " . $value',
    "shell_exec($q)",
    "function nextJob() {",
  ],
  ...["js", "ts"].map(
    (ext) =>
      [
        ext,
        "const q = ",
        "`SELECT * FROM items WHERE id=${value}`",
        "db.query(q)",
        "`git log ${value}`",
        "exec(q)",
        "function nextJob() {",
      ] as const
  ),
] as const;

for (const [ext, prefix, sql, query, shell, execute, boundary] of cases) {
  describe(ext, () => {
    const file = "job." + ext;
    const fragment = sql.replace(/(?:SELECT \*|DELETE) FROM items /, "");
    const name = ext === "php" ? "$q" : "q";
    const comment = ["py", "rb"].includes(ext) ? "#" : "//";
    const commandRule = ["js", "ts"].includes(ext) ? "ANVIL-R002" : "ANVIL-R008";
    async function review(lines: string[], name = file) {
      await writeFile(path.join(root, name), lines.join("\n"));
      return reviewProject(root, { all: true });
    }
    it("reports a single high finding with the original line at each sink", async () => {
      for (const [rhs, sink, ruleId] of [
        [fragment, query, "ANVIL-R007"],
        [shell, execute, commandRule],
      ] as const) {
        const report = await review([prefix + rhs, "  " + sink]);
        expect(report.findings.filter((f) => f.line === 2 && f.ruleId === ruleId)).toMatchObject([
          { severity: "high", confidence: "medium", evidence: sink + " — '" + name + "' built from values on line 1" },
        ]);
      }
    });
    it("reports SQL only once and rejects safe shell look-alikes", async () => {
      const report = await review([prefix + sql, query]);
      expect(report.findings.filter((f) => f.ruleId === "ANVIL-R007").map((f) => f.line)).toEqual([
        ext === "java" ? 2 : 1,
      ]);
      for (const reset of [boundary, name + ' = "fixed"']) {
        expect((await review([prefix + shell, reset, execute])).findings.filter((f) => f.severity === "high")).toEqual(
          []
        );
      }
      expect(
        (await review([prefix + sql.replace("value", "LIMIT"), query])).findings.filter(
          (f) => f.ruleId === "ANVIL-R007"
        )
      ).toEqual([]);
    });
    it("ignores parameters, constants, resets, comments, quoted calls and other functions", async () => {
      for (const lines of [
        [prefix + '"SELECT * FROM items WHERE id=?"', query.replace("q)", "q, value)")],
        [prefix + sql.replace("value", "LIMIT"), query],
        [prefix + sql, name + ' = "fixed"', query],
        [prefix + sql, boundary, query],
        [prefix + sql, comment + " " + query],
        [prefix + sql, 'print("' + query + '")'],
        [prefix + sql, query.replace(/q(?=[,)])/, "other")],
        [prefix + shell.replace("value", "LIMIT"), execute],
      ]) {
        expect(
          (await review(lines)).findings.filter((f) => f.severity === "high"),
          lines.join("\n")
        ).toEqual([]);
      }
    });
    it("accepts a 40-line separation and rejects 41", async () => {
      for (const gap of [40, 41]) {
        const report = await review([prefix + shell, ...Array<string>(gap - 1).fill(""), execute]);
        expect(report.findings.some((f) => f.line === gap + 1 && f.severity === "high")).toBe(gap === 40);
      }
    });
    it("honors sink suppression and excludes fixture paths", async () => {
      const report = await review([
        prefix + fragment,
        comment + " anvil-disable-next-line ANVIL-R007 -- locally reviewed",
        query,
      ]);
      expect(report.findings.some((f) => f.line === 3)).toBe(false);
      expect(report.inlineSuppressions).toContainEqual(
        expect.objectContaining({ line: 3, ruleId: "ANVIL-R007", reason: "locally reviewed" })
      );
      await mkdir(path.join(root, "fixtures"));
      expect(
        (await review([prefix + sql, query], "fixtures/" + file)).findings.some((f) => f.file.startsWith("fixtures/"))
      ).toBe(false);
    });
  });
}
it("keeps comments and multiline templates out of the flow tracker", async () => {
  await writeFile(
    path.join(root, "job.ts"),
    [
      "const message = `",
      'const q = "SELECT * FROM items WHERE id=" + value;',
      "db.query(q);",
      "`;",
      'const cmd = "git log " + branch;',
      "/* ignored",
      "exec(cmd);",
      "*/",
      "const note = `exec(cmd)`;",
      "exec(cmd);",
    ].join("\n")
  );
  const report = await reviewProject(root, { all: true });
  expect(report.findings.filter((f) => f.builderLine).map((f) => f.line)).toEqual([10]);
});
it("handles percent formatting, numbers, shell flags, and inline suppression", async () => {
  await writeFile(
    path.join(root, "job.py"),
    [
      'q = "SELECT * FROM items WHERE id=%d" % 12',
      "cursor.execute(q)",
      'q = "SELECT * FROM items WHERE id=%s" % value',
      "cursor.execute(q)",
      'cmd = "git log " + branch',
      "subprocess.run(cmd, shell=False)",
      "os.system(cmd) # anvil-disable-line ANVIL-R008 -- already checked",
      "os.system(cmd)",
    ].join("\n")
  );
  const report = await reviewProject(root, { all: true });
  expect(report.findings.map((f) => f.line)).toEqual([3, 8]);
  expect(report.inlineSuppressions).toContainEqual(expect.objectContaining({ line: 7, ruleId: "ANVIL-R008" }));
});
it("joins at most fifteen physical lines", async () => {
  for (const size of [15, 16]) {
    const lines = [
      "connection.prepareStatement(",
      ...Array<string>(size - 3).fill(""),
      '"SELECT * FROM items WHERE name="',
      "+ value);",
    ];
    await writeFile(path.join(root, "job.java"), lines.join("\n"));
    expect((await reviewProject(root, { all: true })).findings.map((f) => f.line)).toEqual(size === 15 ? [1] : []);
  }
});
it("reports the prepareStatement call on line 44 and honors suppressions there", async () => {
  const file = path.join(root, "Assignment5.java");
  async function inspect(assignment: string, call: string) {
    await writeFile(
      file,
      ["\n".repeat(42) + assignment, call, '"select password from users where userid = \'"', '+ user + "\'");'].join(
        "\n"
      )
    );
    return reviewProject(root, { all: true });
  }
  const assignment = "PreparedStatement statement =";
  const call = "    connection.prepareStatement(";
  expect((await inspect(assignment, call)).findings).toMatchObject([
    { ruleId: "ANVIL-R007", line: 44, confidence: "medium" },
  ]);
  for (const [first, second] of [
    [assignment, call + " // anvil-disable-line ANVIL-R007 -- reviewed"],
    [assignment + " // anvil-disable-next-line ANVIL-R007 -- reviewed", call],
  ] as const) {
    const report = await inspect(first, second);
    expect(report.findings).toEqual([]);
    expect(report.inlineSuppressions).toMatchObject([{ ruleId: "ANVIL-R007", line: 44, reason: "reviewed" }]);
  }
});
it("joins formatted SQL and reports the first line exactly once", async () => {
  for (const [file, lines] of [
    [
      "job.java",
      ["String query =", '"SELECT * FROM items WHERE name = "', "+ name", '+ "";', "stmt.executeQuery(query);"],
    ],
    ["job.java", ["connection.prepareStatement(", '"select id from items where name = "', "+ user);"]],
    ["job.py", ["query = (", 'f"SELECT * FROM items WHERE id={value}"', ")", "cursor.execute(query)"]],
  ] as const) {
    const input = path.join(root, file);
    await writeFile(input, lines.join("\n"));
    const report = await reviewProject(root, { all: true });
    expect(report.findings.filter((f) => f.file === file)).toMatchObject([
      { line: 1, ruleId: "ANVIL-R007", confidence: "medium" },
    ]);
    await writeFile(
      input,
      [
        file.endsWith(".py")
          ? "# anvil-disable-next-line ANVIL-R007 -- reviewed"
          : "// anvil-disable-next-line ANVIL-R007 -- reviewed",
        ...lines,
      ].join("\n")
    );
    expect((await reviewProject(root, { all: true })).findings.filter((f) => f.file === file)).toEqual([]);
  }
});
it("joins shell calls and respects the most recent assignment", async () => {
  await writeFile(
    path.join(root, "job.py"),
    [
      'command = f"nslookup {domain}"',
      "process = subprocess.Popen(",
      "command, shell=True, stdout=subprocess.PIPE)",
      'subprocess.run(["git", command])',
    ].join("\n")
  );
  await writeFile(
    path.join(root, "job.java"),
    ['String cmd = "";', 'cmd = "git log " + branch;', "Runtime.getRuntime().exec(cmd);"].join("\n")
  );
  await writeFile(path.join(root, "job.go"), ['cmd := "git " + branch', 'exec.Command("git", "log", cmd)'].join("\n"));
  expect((await reviewProject(root, { all: true })).findings).toMatchObject([
    { file: "job.java", line: 3, builderLine: 2 },
    { file: "job.py", line: 2, builderLine: 1 },
  ]);
});
it("limits diff findings to changed sinks even with unchanged builders", async () => {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  git("init", "-q");
  const java = path.join(root, "Query.java");
  const old = ["String query =", '"SELECT * FROM items WHERE id="', "+ value;"].join("\n");
  await writeFile(java, old + "\n");
  for (const [ext, prefix, , , shell, execute] of cases)
    await writeFile(path.join(root, "job." + ext), prefix + shell + "\n" + execute + "\n");
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "base");
  await writeFile(java, old + "\n" + old.replace("query", "another") + "\n");
  for (const [ext, prefix, , , shell, execute] of cases)
    await writeFile(path.join(root, "job." + ext), prefix + shell + "\n" + execute + "\n  " + execute + "\n");
  for (const changedLinesOnly of [false, true]) {
    const gate = await evaluateGate(root, { diffOnly: true, changedLinesOnly });
    expect(gate.activeFindings.filter((f) => f.id === "ANVIL-R007").map((f) => f.line)).toEqual([4]);
    const flows = gate.activeFindings.filter(
      (f) => ["ANVIL-R008", "ANVIL-R002"].includes(f.id) && f.severity === "high"
    );
    expect(flows.map((f) => [f.file, f.line]).sort()).toEqual(cases.map(([ext]) => ["job." + ext, 3]).sort());
  }
});

describe("constant SQL split by a formatter", () => {
  it("folds literal-only concatenation", async () => {
    const { foldLiterals } = await import("../src/core/code-review.js");
    expect(foldLiterals('prepareStatement( "SELECT * FROM t WHERE a = ? AND b =" + " ?");')).toBe(
      'prepareStatement( "SELECT * FROM t WHERE a = ? AND b = ?");'
    );
    expect(foldLiterals('"SELECT a FROM t WHERE x = \'" + name + "\'"')).toBe(
      '"SELECT a FROM t WHERE x = \'" + name + "\'"'
    );
    expect(foldLiterals("$q = 'SELECT a FROM t ' . 'WHERE id = ?';")).toBe("$q = 'SELECT a FROM t WHERE id = ?';");
  });
});

describe("foldLiterals stays linear", () => {
  it("handles long hostile input quickly", async () => {
    const { foldLiterals } = await import("../src/core/code-review.js");
    const hostile = '"' + '\\"!'.repeat(50_000);
    const started = Date.now();
    foldLiterals(hostile);
    foldLiterals('"a" + '.repeat(20_000) + '"b"');
    expect(Date.now() - started).toBeLessThan(500);
    expect(foldLiterals('"a" + "b" + "c"')).toBe('"abc"');
    expect(foldLiterals('"a" + x + "b" + "c"')).toBe('"a" + x + "bc"');
    expect(foldLiterals('"a\\" + " still one string"')).toBe('"a\\" + " still one string"');
  });
});
