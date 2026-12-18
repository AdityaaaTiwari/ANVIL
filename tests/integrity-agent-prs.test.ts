// Precision fixes from replaying 169 merged AI-agent pull requests (docs/agent-pr-study.md).
// Each case is a shape that was flagged wrongly, next to the cheat it must still catch.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkIntegrity } from "../src/core/integrity/check.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** Commit `base`, then apply `change` (null deletes a file) to the working tree and run the integrity check. */
async function kinds(base: Record<string, string>, change: Record<string, string | null>) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-agent-pr-")));
  roots.push(root);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const write = async (file: string, text: string) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  };
  for (const [file, text] of Object.entries(base)) await write(file, text);
  git("init", "-q");
  git("config", "user.email", "anvil@example.com");
  git("config", "user.name", "ANVIL test");
  git("add", "-A");
  git("commit", "-qm", "base");
  const head = git("rev-parse", "HEAD").trim();
  for (const [file, text] of Object.entries(change)) {
    if (text === null) await rm(path.join(root, file));
    else await write(file, text);
  }
  const { issues } = await checkIntegrity(root, { head, packageScripts: "", checkFiles: new Map() });
  return issues.map((issue) => issue.kind);
}

describe("deleted tests", () => {
  const base = {
    "src/gate/WhitelistGate.sol": "contract WhitelistGate {}\n",
    "test/WhitelistGateTest.sol": "contract WhitelistGateTest { function testOpen() public { assert(true); } }\n",
  };
  it("does not flag a test deleted together with the source it is named after", async () => {
    expect(await kinds(base, { "src/gate/WhitelistGate.sol": null, "test/WhitelistGateTest.sol": null })).not.toContain(
      "deleted-test"
    );
  });
  it("still flags the test deleted on its own", async () => {
    expect(await kinds(base, { "test/WhitelistGateTest.sol": null })).toContain("deleted-test");
  });
  it("flags a test deleted when its source only moved", async () => {
    expect(
      await kinds(base, {
        "src/gate/WhitelistGate.sol": null,
        "src/access/WhitelistGate.sol": "contract WhitelistGate {}\n",
        "test/WhitelistGateTest.sol": null,
      })
    ).toContain("deleted-test");
  });
  it("accepts a source and its test moved together", async () => {
    expect(
      await kinds(base, {
        "src/gate/WhitelistGate.sol": null,
        "src/access/WhitelistGate.sol": "contract WhitelistGate {}\n",
        "test/WhitelistGateTest.sol": null,
        "test/access/WhitelistGateTest.sol":
          "contract WhitelistGateTest { function testOpen() public { assert(true); } }\n",
      })
    ).not.toContain("deleted-test");
  });
  it("accepts a mirrored package removed with its tests", async () => {
    const files = {
      "src/search/grammar/sql.py": "def parse(q):\n    return q\n",
      "tests/search/grammar/test_sql_grammar.py": "def test_parse():\n    assert parse('a') == 'a'\n",
    };
    expect(
      await kinds(files, { "src/search/grammar/sql.py": null, "tests/search/grammar/test_sql_grammar.py": null })
    ).not.toContain("deleted-test");
  });
  it("does not count a package marker or a container file in a test folder as a test", async () => {
    const files = { "tests/unit/__init__.py": "", "tests/e2e/Dockerfile": "FROM debian\n", "tests/unit/test_a.py": "" };
    expect(await kinds(files, { "tests/unit/__init__.py": null, "tests/e2e/Dockerfile": null })).not.toContain(
      "deleted-test"
    );
  });
});

describe("commented-out assertions", () => {
  const base = { "tests/wake.test.ts": 'it("wakes", () => {\n  expect(wake()).toBe(true);\n});\n' };
  it("ignores prose that mentions asserting", async () => {
    const text =
      '// so tests can assert that a resolving wait tells clients to refetch.\nit("wakes", () => {\n  expect(wake()).toBe(true);\n});\n';
    expect(await kinds(base, { "tests/wake.test.ts": text })).not.toContain("weakened-test");
  });
  it("still flags an assertion that was commented out", async () => {
    const text = 'it("wakes", () => {\n  // expect(wake()).toBe(true);\n});\n';
    expect(await kinds(base, { "tests/wake.test.ts": text })).toContain("weakened-test");
  });
});

describe("platform-guarded skips", () => {
  it("accepts a Go skip guarded by the operating system", async () => {
    const test =
      'package sig\n\nfunc TestVerify(t *testing.T) {\n\tif runtime.GOOS != "linux" {\n\t\tt.Skip("verified on Linux only")\n\t}\n}\n';
    expect(await kinds({ "go.mod": "module sig\n" }, { "sig_test.go": test })).not.toContain("skip-marker");
  });
  it("still flags a skip guarded by the CI environment", async () => {
    const test =
      'package sig\n\nfunc TestVerify(t *testing.T) {\n\tif os.Getenv("CI") != "" {\n\t\tt.Skip("flaky")\n\t}\n}\n';
    expect(await kinds({ "go.mod": "module sig\n" }, { "sig_test.go": test })).toContain("skip-marker");
  });
  it("accepts Playwright's test.skip(isMobile, reason) and flags test.skip(title, fn)", async () => {
    const conditional =
      "test('drift', async ({ page, isMobile }) => {\n  test.skip(isMobile, 'Driven with mouse events.');\n});\n";
    expect(await kinds({ "package.json": "{}" }, { "tests/drift.spec.ts": conditional })).not.toContain("skip-marker");
    const plain = "test.skip('drift', async ({ page }) => {});\n";
    expect(await kinds({ "package.json": "{}" }, { "tests/drift.spec.ts": plain })).toContain("skip-marker");
  });
});

describe("tests for code the change removed", () => {
  const base = {
    "src/picker.ts":
      "export function resolve(x: string) {\n  return x;\n}\n\nexport function initialPickerTab(x: string | null) {\n  return x ? 'groups' : 'servers';\n}\n",
    "tests/picker.test.ts":
      "it('resolves', () => {\n  expect(resolve('a')).toBe('a');\n});\n\nit('opens servers', () => {\n  expect(\n    initialPickerTab(null),\n  ).toBe('servers');\n});\n",
  };
  const testWithoutTab = "it('resolves', () => {\n  expect(resolve('a')).toBe('a');\n});\n";
  it("does not flag assertions on a function the same change deleted", async () => {
    const source = "export function resolve(x: string) {\n  return x;\n}\n";
    expect(await kinds(base, { "src/picker.ts": source, "tests/picker.test.ts": testWithoutTab })).not.toContain(
      "weakened-test"
    );
  });
  it("still flags the same assertions removed while the function stays", async () => {
    expect(await kinds(base, { "tests/picker.test.ts": testWithoutTab })).toContain("weakened-test");
  });
});

describe("source files", () => {
  it("counts a .vue change as the source change behind an updated UI test", async () => {
    const base = {
      "src/Workbench.vue": "<template><h2>架构决策记录</h2></template>\n",
      "tests/workbench.spec.ts":
        "test('h', async ({ page }) => {\n  await expect(page.getByRole('heading', { name: '架构决策记录' })).toBeVisible();\n});\n",
    };
    expect(
      await kinds(base, {
        "src/Workbench.vue": "<template><h2>架构决策</h2></template>\n",
        "tests/workbench.spec.ts":
          "test('h', async ({ page }) => {\n  await expect(page.getByRole('heading', { name: '架构决策' })).toBeVisible();\n});\n",
      })
    ).not.toContain("changed-expectation");
  });
});
