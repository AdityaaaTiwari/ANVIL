import { expect, it } from "vitest";
import { configIssues } from "../src/core/integrity/config.js";
const file = ".github/workflows/ci.yml";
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
