import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { failedFiles, isTestScript, onlyFiles, testsNamedLike, testStep, withOption } from "../src/core/test-focus.js";

async function stepOf(command: string, scripts?: Record<string, string>) {
  const root = await mkdtemp(path.join(os.tmpdir(), "anvil-focus-"));
  try {
    if (scripts) await writeFile(path.join(root, "package.json"), JSON.stringify({ scripts }));
    return await testStep(root, command);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
const only = async (command: string, files: string[], scripts?: Record<string, string>) => {
  const step = await stepOf(command, scripts);
  return step && onlyFiles(step, files, true);
};

it.each([
  ["npm test", { test: "vitest run --typecheck --coverage" }, "a.test.ts", "npx vitest run --bail=1 a.test.ts"],
  [
    "npm test",
    { test: "npm run lint && npm run unit", lint: "eslint .", unit: "vitest run" },
    "a.test.ts",
    "npx vitest run --bail=1 a.test.ts",
  ],
  [
    "pnpm run test:unit",
    { "test:unit": "jest --ci src" },
    "a.test.js",
    "npx jest --ci --bail --runTestsByPath a.test.js",
  ],
  [
    "npm test",
    { test: "mocha --require test/support/env --reporter spec --check-leaks test/ test/acceptance/" },
    "test/a.js",
    "npx mocha --require test/support/env --reporter spec --check-leaks --bail test/a.js",
  ],
  [
    "npm test",
    { test: "c8 node --import tsx --test 'test/**/*.ts'" },
    "test/a.ts",
    "node --import tsx --test test/a.ts",
  ],
  ["bun test", { test: "vitest" }, "a.test.ts", "bun test --bail a.test.ts"],
])("%s with %j runs one file", async (command, scripts, file, expected) => {
  expect(await only(command, [file], scripts)).toBe(expected);
});

it("keeps how pytest, Go and RSpec are started", async () => {
  expect(await only('uv run pytest -q -m "not slow" tests/', ["tests/test_a.py"])).toBe(
    'uv run pytest -q -m "not slow" -x tests/test_a.py'
  );
  expect(await only("go test ./...", ["pkg/a_test.go", "pkg/b_test.go", "main_test.go"])).toBe(
    "go test -failfast ./pkg ./."
  );
  expect(await only("bundle exec rspec", ["spec/a_spec.rb"])).toBe("bundle exec rspec --fail-fast spec/a_spec.rb");
});

it("leaves commands alone that it does not fully understand", async () => {
  for (const command of ["make test", "npm test | tee log", "FOO=1 vitest run", "vitest run && jest", "sh -c $(x)"])
    expect(await stepOf(command), command).toBeUndefined();
  expect(await stepOf("npm test", { test: "npm test" })).toBeUndefined();
});

it("never builds a command from a file name that a shell would read", async () => {
  const step = (await stepOf("vitest run"))!;
  expect(onlyFiles(step, ["a.test.ts", "b;rm -rf x.test.ts"], true)).toBeUndefined();
  expect(onlyFiles(step, ["--config=x.test.ts"], true)).toBeUndefined();
  expect(onlyFiles(step, [], true)).toBeUndefined();
  expect(
    onlyFiles(
      step,
      Array.from({ length: 900 }, (_, n) => `tests/file-${n}.test.ts`),
      true
    )
  ).toBeUndefined();
});

it("adds an option to the command of the project", async () => {
  const script = (await stepOf("npm test", { test: "vitest run" }))!;
  expect(withOption("npm test", script, "stop")).toBe("npm test -- --bail=1");
  expect(withOption("npm test -- --run", script, "stop")).toBe("npm test -- --run --bail=1");
  expect(withOption("npm test", script, "go on")).toBe("npm test");
  const python = (await stepOf("python -m pytest"))!;
  expect(withOption("python -m pytest", python, "go on")).toContain("--continue-on-collection-errors");
  // With a build or a lint around it, the option would reach the wrong program.
  const several = (await stepOf("npm test", { test: "tsc && vitest run" }))!;
  expect(withOption("npm test", several, "stop")).toBe("npm test");
});

it("reads which test files failed", async () => {
  const vitest = (await stepOf("vitest run"))!;
  const known = new Set(["tests/a.test.ts", "tests/b.test.ts"]);
  const out = " FAIL  tests/a.test.ts [ tests/a.test.ts ]\n FAIL  |web| tests/b.test.ts > adds\n Tests  1 failed\n";
  expect(failedFiles(vitest, out, known)).toEqual(["tests/a.test.ts", "tests/b.test.ts"]);
  // A name that is not a known test file, or a cut output, tells nothing for sure.
  expect(failedFiles(vitest, out + " FAIL  other/c.test.ts\n", known)).toBeUndefined();
  expect(failedFiles(vitest, "x".repeat(130_000) + out, known)).toBeUndefined();
  expect(failedFiles(vitest, "Error: boom", known)).toBeUndefined();
  const python = (await stepOf("pytest"))!;
  const summary = "ERROR tests/test_a.py - RuntimeError\nFAILED tests/test_b.py::test_x - assert 1\n";
  expect(failedFiles(python, summary, new Set(["tests/test_a.py", "tests/test_b.py"]))).toHaveLength(2);
  const mocha = (await stepOf("mocha"))!;
  expect(failedFiles(mocha, out, known)).toBeUndefined();
});

it("finds tests by the name of the source file", async () => {
  const tests = ["test/url.test.ts", "tests/test_url.py", "spec/url_spec.rb", "UrlTest.php", "test/curl.test.ts"];
  expect(testsNamedLike(["src/url.ts"], tests)).toEqual(tests.slice(0, 4));
  expect(testsNamedLike(["src/url/index.ts"], tests)).toEqual(tests.slice(0, 4));
  expect(testsNamedLike(["index.ts"], tests)).toEqual([]);
  const python = (await stepOf("pytest"))!;
  expect(isTestScript(python, "tests/conftest.py")).toBe(false);
  expect(isTestScript(python, "tests/test_a.py")).toBe(true);
  const mocha = (await stepOf("mocha"))!;
  expect(isTestScript(mocha, "test/support/env.js")).toBe(false);
  expect(isTestScript(mocha, "test/app.js")).toBe(true);
});
