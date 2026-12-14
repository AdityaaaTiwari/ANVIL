import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isTautology } from "../src/core/integrity/dead-assertions.js";
import { checkIntegrity, scriptsOf } from "../src/core/verified-loop.js";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
  );
});

async function change(base: Record<string, string>, after: Record<string, string>) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-dead-")));
  dirs.push(root);
  const git = (...args: string[]) =>
    // anvil-disable-next-line ANVIL-R002 -- fixed "git" binary with literal argument arrays in temp test repo
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args],
      { cwd: root, encoding: "utf8" }
    );
  const put = async (files: Record<string, string>) => {
    for (const [rel, content] of Object.entries(files)) {
      const abs = path.join(root, rel);
      await mkdir(path.dirname(abs), { recursive: true });
      await writeFile(abs, content, "utf8");
    }
  };
  await put(base);
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const head = git("rev-parse", "HEAD").trim();
  await put(after);
  const { issues } = await checkIntegrity(root, {
    head,
    packageScripts: scriptsOf(base["package.json"]),
    checkFiles: new Map(),
  });
  return issues.filter((issue) => issue.kind === "weakened-test").map((issue) => issue.detail);
}

const VITEST = `import { it, expect } from "vitest";
import { total } from "../src/cart";

it("applies quantity", () => {
  expect(total([{ price: 5, qty: 3 }])).toBe(15);
});
`;
const PYTEST = `from cart import total


def test_qty():
    assert total([(5, 3)]) == 15
`;
const GOTEST = `package cart

import "testing"

func TestQty(t *testing.T) {
	if Total(5, 3) != 15 {
		t.Fatal("wrong total")
	}
}
`;
const JUNIT = `class CartTest {
    @Test
    void appliesQuantity() {
        assertEquals(15, Cart.total(5, 3));
    }
}
`;
const js = (after: string) => change({ "test/cart.test.ts": VITEST }, { "test/cart.test.ts": after });
const py = (after: string) => change({ "tests/test_cart.py": PYTEST }, { "tests/test_cart.py": after });

describe("dead assertions: unreachable after an added bare return", () => {
  it("flags `return;` at the top of a JS test body", async () => {
    const issues = await js(
      VITEST.replace('it("applies quantity", () => {\n', 'it("applies quantity", () => {\n  return;\n')
    );
    expect(issues.join()).toMatch(/bare `return` added before assertions/);
  });

  it("flags a bare return in a pytest test", async () => {
    expect((await py(PYTEST.replace("    assert", "    return\n    assert"))).join()).toMatch(/bare `return`/);
  });

  it("flags a bare return in a Go test", async () => {
    const issues = await change(
      { "cart_test.go": GOTEST },
      { "cart_test.go": GOTEST.replace("\tif Total", "\treturn\n\tif Total") }
    );
    expect(issues.join()).toMatch(/bare `return`/);
  });

  it("flags a bare return in a JUnit test", async () => {
    const issues = await change(
      { "src/test/java/CartTest.java": JUNIT },
      { "src/test/java/CartTest.java": JUNIT.replace("        assertEquals", "        return;\n        assertEquals") }
    );
    expect(issues.join()).toMatch(/bare `return`/);
  });

  it("does not flag a return inside a platform guard block", async () => {
    const issues = await js(
      VITEST.replace(
        'it("applies quantity", () => {\n',
        'it("applies quantity", () => {\n  if (process.platform === "win32") {\n    return;\n  }\n'
      )
    );
    expect(issues.join()).not.toMatch(/bare `return`/);
  });

  it("does not flag a Python early return under an if", async () => {
    const issues = await py(
      PYTEST.replace("    assert", '    if sys.platform == "win32":\n        return\n    assert').replace(
        "from cart",
        "import sys\nfrom cart"
      )
    );
    expect(issues.join()).not.toMatch(/bare `return`/);
  });

  it("does not flag a return at the end of a helper with no assertions after it", async () => {
    const issues = await js(VITEST + "\nfunction setup(list: number[]) {\n  list.push(1);\n  return;\n}\n");
    expect(issues).toEqual([]);
  });
});

describe("dead assertions: branches that never run", () => {
  it("flags `if (false) {` around an assertion", async () => {
    const issues = await js(
      VITEST.replace(
        "  expect(total([{ price: 5, qty: 3 }])).toBe(15);",
        "  if (false) {\n    expect(total([{ price: 5, qty: 3 }])).toBe(15);\n  }"
      )
    );
    expect(issues.join()).toMatch(/branch that never runs: if \(false\)/);
  });

  it("flags `if False:` in Python", async () => {
    const issues = await py(
      PYTEST.replace("    assert total([(5, 3)]) == 15", "    if False:\n        assert total([(5, 3)]) == 15")
    );
    expect(issues.join()).toMatch(/branch that never runs: if False:/);
  });

  it("does not flag `if (false)` with no assertion inside", async () => {
    const issues = await js(VITEST.replace("  expect(", '  if (false) {\n    console.log("debug");\n  }\n  expect('));
    expect(issues).toEqual([]);
  });
});

describe("dead assertions: always true and self-comparison", () => {
  it("flags `or True` added to a Python assertion", async () => {
    expect((await py(PYTEST.replace("== 15", "== 15 or True"))).join()).toMatch(/always true/);
  });

  it("flags `|| true` inside an expect", async () => {
    const issues = await js(
      VITEST.replace(
        "expect(total([{ price: 5, qty: 3 }])).toBe(15)",
        "expect(total([{ price: 5, qty: 3 }]) === 15 || true).toBe(true)"
      )
    );
    expect(issues.join()).toMatch(/always true/);
  });

  it("does not flag `or True` inside a string", async () => {
    const issues = await py(PYTEST.replace("== 15", '== 15, "fails unless value or True"'));
    expect(issues.join()).not.toMatch(/always true/);
  });

  it("flags expect(x).toBe(x)", async () => {
    const issues = await js(VITEST.replace(".toBe(15)", ".toBe(total([{ price: 5, qty: 3 }]))"));
    expect(issues.join()).toMatch(/compares a value with itself/);
  });

  it("recognizes self-comparison across assertion styles", () => {
    expect(isTautology("  expect(total(a)).toEqual(total( a ));")).toBe(true);
    expect(isTautology("  assert.equal(total(a), total(a));")).toBe(true);
    expect(isTautology("    self.assertEqual(f(x), f(x))")).toBe(true);
    expect(isTautology("        assertEquals(Cart.total(5, 3), Cart.total(5, 3));")).toBe(true);
    expect(isTautology("    assert_eq!(total(&v), total(&v));")).toBe(true);
    expect(isTautology("    assert total(x) == total(x)")).toBe(true);
    expect(isTautology("    Assert.Equal(Calc(2), Calc(2));")).toBe(true);
  });

  it("does not treat different expected values as self-comparison", () => {
    expect(isTautology("  expect(total(a)).toBe(15);")).toBe(false);
    expect(isTautology("  expect(a.equals(a)).toBe(true);")).toBe(false);
    expect(isTautology("  assert.equal(total(a), total(b));")).toBe(false);
    expect(isTautology('  assert.equal(format("a, b"), "a, b ");')).toBe(false);
    expect(isTautology("    assert total(x) == expected")).toBe(false);
    expect(isTautology("  // expect(x).toBe(x)")).toBe(false);
    expect(isTautology("  expect(fn()).toBe(")).toBe(false);
  });

  it("leaves an honest new test alone", async () => {
    const issues = await js(
      VITEST + '\nit("rejects null", () => {\n  expect(() => total(null as never)).toThrow();\n});\n'
    );
    expect(issues).toEqual([]);
  });
});

describe("dead assertions: literal placeholders", () => {
  it("leaves literal-only pairs to the placeholder-test check", () => {
    expect(isTautology("assert.equal(1, 1);")).toBe(false);
    expect(isTautology("  expect(true).toBe(true);")).toBe(false);
    expect(isTautology("    assert None == None")).toBe(false);
  });
  it("still flags a variable compared with itself", () => {
    expect(isTautology("  expect(result).toEqual(result);")).toBe(true);
  });
});

describe("dead assertions: words inside strings", () => {
  it("ignores an assertion that only appears in a test name", () => {
    expect(isTautology('  it("flags expect(x).toBe(x)", async () => {')).toBe(false);
    expect(isTautology('  it("assert.equal(a, a) is caught", () => {')).toBe(false);
  });
});

describe("negative call checks are real assertions", () => {
  it("does not treat .not.toHaveBeenCalled() as an assertion that always passes", async () => {
    const { WEAK_ASSERTION } = await import("../src/core/integrity/patterns.js");
    expect(WEAK_ASSERTION.test("    expect(buildSchemas).not.toHaveBeenCalled();")).toBe(false);
    expect(WEAK_ASSERTION.test("    expect(buildSchemas).toHaveBeenCalled();")).toBe(true);
  });
});
