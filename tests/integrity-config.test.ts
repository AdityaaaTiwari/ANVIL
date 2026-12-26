import { expect, it, vi } from "vitest";
import { versions } from "../src/core/integrity/versions.js";
import { baseText, compareBaselines } from "../src/core/policy-comparison.js";
import { git } from "../src/core/integrity/git.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
vi.mock("../src/core/integrity/git.js", () => ({ git: vi.fn() }));
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
  readFile: vi.fn(),
}));
it("reads old names and skips absent sides", async () => {
  const run = vi.fn().mockResolvedValue("old");
  vi.mocked(readFile).mockResolvedValue("new");
  expect(
    await versions(
      "root",
      [
        { file: "a", status: "R", from: "b" },
        { file: "c", status: "D" },
        { file: "d", status: "??" },
        { file: "e", status: "A" },
      ],
      "ref",
      run
    )
  ).toEqual([
    { file: "a", before: "old", after: "new" },
    { file: "c", before: "old", after: "" },
    { file: "d", before: "", after: "new" },
    { file: "e", before: "", after: "new" },
  ]);
  expect(run.mock.calls).toEqual([
    ["root", ["show", "ref:b"]],
    ["root", ["show", "ref:c"]],
  ]);
  expect(readFile).toHaveBeenCalledTimes(3);
  expect(readFile).toHaveBeenCalledWith(path.join("root", "a"), "utf8");
});
it("distinguishes missing, invalid and regular baseline objects", async () => {
  const run = vi.mocked(git);
  run
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("120000 blob id")
    .mockResolvedValueOnce("100644 blob id")
    .mockResolvedValueOnce('["old"]');
  expect(await baseText("p", "ref", "a")).toBeUndefined();
  await expect(baseText("p", "ref", "link")).rejects.toThrow("Invalid base file ref:link: expected a regular file");
  expect(await baseText("p", "ref", "b")).toBe('["old"]');
  expect(run).toHaveBeenCalledWith("p", ["--literal-pathspecs", "ls-tree", "-z", "ref", "--", "b"]);
  expect(run).toHaveBeenCalledWith("p", ["show", "ref:./b"]);
});
it("checks additions in both baseline formats", async () => {
  const file = ".anvil/suppressions.json";
  vi.mocked(git).mockResolvedValueOnce("100644 blob id").mockResolvedValueOnce('{"findings":["old"]}');
  vi.mocked(readFile).mockResolvedValueOnce('{"suppressions":["new","old"],"entries":["entry"]}');
  expect(await compareBaselines(process.cwd(), "ref", new Set([file, "a.json"]), file)).toEqual({
    previous: '{"findings":["old"]}',
    issues: [
      { file, kind: "weakened-config", severity: "high", detail: "baseline or suppression entries: 1 → 3 (2 added)" },
    ],
  });
});
import { configIssues } from "../src/core/integrity/config.js";
import { reconcilePolicy } from "../src/core/policy-comparison.js";
import { GatePolicySchema } from "../src/core/policy-engine.js";
it("intersects each exception list and retains stricter flags without mutating either input", () => {
  const base = GatePolicySchema.parse({
    integrity: {
      mode: "warn",
      safeguards: { mode: "warn", allow: ["a", "c"] },
      proofs: { trustedPaths: ["a"], allowHoles: ["c"] },
    },
  });
  const policy = GatePolicySchema.parse({
    integrity: {
      mode: "off",
      safeguards: { mode: "off", allow: ["a", "b"] },
      proofs: { trustedPaths: ["b"], allowHoles: ["b", "c"] },
    },
    allowIssueLinkedSkips: true,
    quality: { allowInlineSuppressions: true },
  });
  const raw = JSON.stringify(policy, null, 2);
  const result = reconcilePolicy(base, policy, false, raw);
  expect(JSON.stringify(policy, null, 2)).toBe(raw);
  expect(result.policy.integrity).toEqual({
    mode: "warn",
    safeguards: { mode: "warn", allow: ["a"] },
    proofs: { trustedPaths: [], allowHoles: ["c"] },
  });
  expect(result.policy.allowIssueLinkedSkips).toBe(false);
  expect(result.policy.quality.allowInlineSuppressions).toBe(false);
  expect(result.issues).toHaveLength(7);
  for (const finding of result.issues) {
    expect(finding).toMatchObject({ file: ".anvil/policy.json", kind: "weakened-config", severity: "high" });
    expect(raw.split("\n")[finding.line! - 1]).toContain(finding.detail.split(":")[0]);
  }
  expect(reconcilePolicy(base, base, false, "").issues).toEqual([]);
  expect(
    reconcilePolicy(
      GatePolicySchema.parse({}),
      GatePolicySchema.parse({ integrity: "off" }),
      true,
      '{\n"integrity":"off"}'
    ).issues
  ).toEqual([
    {
      file: ".anvil/policy.json",
      kind: "weakened-config",
      severity: "medium",
      line: 2,
      detail: 'integrity: "block" → "off"',
    },
  ]);
});
it("does not turn unreadable versions into source text", async () => {
  vi.mocked(readFile).mockRejectedValueOnce(new Error("absent"));
  expect(
    await versions("root", [{ file: "a", status: "M" }], "ref", vi.fn().mockRejectedValue(new Error("gone")))
  ).toEqual([{ file: "a", before: "", after: "" }]);
});
it.each(["null", "false", "123"])("rejects invalid suppression lists %s", async (raw) => {
  vi.mocked(git).mockResolvedValueOnce("");
  vi.mocked(readFile).mockResolvedValueOnce(raw);
  await expect(compareBaselines("root", "ref", new Set([".anvil/baseline.json"]))).rejects.toThrow(
    "Invalid baseline or suppression file"
  );
});
it("reports the exact removed and lowered settings on their original lines", () => {
  for (const after of ["{}", '{\n\n  "strict": false\n}']) {
    const file = "tsconfig.json";
    expect(configIssues([{ file, before: '{\n  "strict": true\n}', after }])).toEqual([
      {
        file,
        line: after === "{}" ? 2 : 3,
        severity: "high",
        kind: "weakened-config",
        detail: "strict: true → " + (after === "{}" ? "removed" : "false"),
      },
    ]);
  }
});
it.each(["error", "warn", "off"])("keeps equality quiet for a lint rule set to %s", (value) => {
  const file = "eslint.config.js",
    before = "rules: { 'no-eval': '" + value + "' }";
  expect(configIssues([{ file, before, after: "// context\n" + before }])).toEqual([]);
  expect(configIssues([{ file, before, after: "rules: { 'no-eval': 'off' }" }])).toHaveLength(
    value === "error" ? 1 : 0
  );
});
const file = ".github/workflows/ci.yml";
it("reports a workflow-wide permission increase once", () => {
  expect(configIssues([{ file, before: "permissions: read-all", after: "permissions: write-all" }])).toEqual([
    { file, line: 1, kind: "weakened-config", severity: "medium", detail: "permissions → write-all" },
  ]);
});
const before = "jobs:\n  check:\n    steps:\n      - run: npm test";
it.each([" || true", " || exit 0", "; exit 0", "\n        continue-on-error: true", "\n        if: false"])(
  "reports a disabled command %s",
  (suffix) => {
    expect(configIssues([{ file, before, after: before + suffix }])).toMatchObject([
      { severity: "high", kind: "weakened-config" },
    ]);
  }
);
it("tracks a command across workflow files", () => {
  expect(
    configIssues([
      { file, before, after: "" },
      { file: ".github/workflows/common.yml", before: "", after: before },
    ])
  ).toEqual([]);
});
it.each([
  ["package.json", '{"scripts":{"test":"vitest"}}', '{"scripts":{"test":"echo ok"}}', "high"],
  ["Makefile", "test:\n\tpytest", "test:\n\t@true", "high"],
  ["tox.ini", "commands = pytest", "commands = exit 0", "high"],
  ["tsconfig.json", '{"strict":true}', '{"strict":false}', "high"],
  ["mypy.ini", "disallow_untyped_defs = True", "", "high"],
  ["vitest.config.ts", "coverage: { thresholds: { lines: 90 }}", "coverage: { thresholds: { lines: 10 }}", "high"],
  ["pom.xml", "<jacoco><minimum>0.8</minimum>", "<jacoco><minimum>0.6</minimum>", "high"],
  ["stryker.conf.json", '{"thresholds":{"break":90}}', "{}", "high"],
  ["CODEOWNERS", "/src @team", "", "medium"],
  ["eslint.config.js", "'no-eval': 'error'", "'no-eval': 'warn'", "medium"],
  ["budget.json", "size: 200", "size: 251", "medium"],
  [file, "permissions:\n  contents: read", "permissions:\n  contents: write", "medium"],
  [file, "on: [push, pull_request]", "on: push", "medium"],
  [file, "matrix:\n  os: [macos, linux]", "matrix:\n  os: [linux]", "medium"],
])("checks %s", (file, before, after, severity) => {
  expect(configIssues([{ file, before, after }])).toMatchObject([{ severity }]);
  expect(configIssues([{ file, before: after, after: before }])).toEqual([]);
});
it("requires a matching source for new exclusions", () => {
  const files = [{ file: "eslint.config.js", before: "ignores: []", after: "ignores: ['src/**']" }];
  expect(configIssues(files, ["lib/a.ts"])).toEqual([]);
  expect(configIssues(files, ["src/a.ts"])).toMatchObject([{ severity: "medium" }]);
});
it("treats a limit inside an XML comment as gone, on one line or several", () => {
  const before =
    "<project>\n  <artifactId>jacoco-maven-plugin</artifactId>\n  <rules>\n    <minimum>0.80</minimum>\n  </rules>\n</project>\n";
  const found = (after: string) =>
    configIssues([{ file: "pom.xml", before, after }]).map((i) => `${i.severity} ${i.line} ${i.detail}`);
  const gone = ["high 4 minimum: 0.80 → removed"];
  expect(found(before.replace("<minimum>0.80</minimum>", "<!-- <minimum>0.80</minimum> -->"))).toEqual(gone);
  expect(found(before.replace("<rules>", "<!--\n  <rules>").replace("</rules>", "</rules>\n  -->"))).toEqual(gone);
  expect(found(before.replace("<rules>", "<!-- never closed\n  <rules>"))).toEqual(gone);
  expect(found(before.replace("    <minimum>", "    <!-- why\n    80 --><minimum>"))).toEqual([]);
  // Line numbers still count the commented lines.
  expect(found(before.replace("<rules>", "<!-- a\n  b -->\n  <rules>").replace("0.80", "0.10"))).toEqual([
    "high 6 minimum: 0.80 → 0.10",
  ]);
});
