import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWorkingTreeIntegrity } from "../src/core/integrity/check.js";
import { asWritten, standardTest } from "../src/core/integrity/test-dialects.js";

/** The styles of JavaScript test libraries, each with a weaker check that earlier versions let through. */
const AVA = 'import test from "ava";';
const TAPE = 'import test from "tape";';
const CHAI = 'import { expect } from "chai";';
const SHOULD = 'import "chai/register-should.js";';
const NODE = 'import { deepEqual, equal, ok, strictEqual as same } from "node:assert/strict";';

const line = (head: string, text: string) => standardTest("a.test.js", head + "\n" + text).split("\n")[1];

describe("one form for every assertion style", () => {
  it.each([
    [AVA, "t.is(total, 40);", "assert.equal(total, 40);"],
    [AVA, 't.truthy(total, "is there");', 'assert.ok(total, "is there");'],
    [AVA, "await t.throwsAsync(load());", "await assert.throws(load());"],
    [TAPE, "st.same(rows, [1]);", "st.same(rows, [1]);".replace("st.same", "assert.deepEqual")],
    [NODE, "equal(total, 40);", "assert.equal(total, 40);"],
    [NODE, "same(total, 40);", "assert.strictEqual(total, 40);"],
    ['import a from "node:assert";', "a.equal(total, 40);", "assert.equal(total, 40);"],
    ['const { equal: eq } = require("assert");', "eq(total, 40);", "assert.equal(total, 40);"],
    ['import $a from "node:assert";', "$a.equal(total, 40);", "assert.equal(total, 40);"],
    ['import * as check from "assert";', "check.ok(total);", "assert.ok(total);"],
    ['import { expect as ex } from "vitest";', "ex(total).toBe(40);", "expect(total).toBe(40);"],
    [CHAI, "expect(total).to.equal(40);", "expect(total).toBe(40);"],
    [CHAI, "expect(rows).to.deep.equal([1]);", "expect(rows).toEqual([1]);"],
    [CHAI, "expect(total).to.not.be.null;", "expect(total).not.toBeNull();"],
    [CHAI, 'expect(total).to.be.a("number");', 'expect(total).toBeTypeOf("number");'],
    [CHAI, "expect(load).to.throw(/late/);", "expect(load).toThrow(/late/);"],
    [SHOULD, "  total(3).should.equal(40);", "  expect(total(3)).toBe(40);"],
    [SHOULD, "total.should.not.exist;", "expect(total).not.toBeDefined();"],
  ])("%s %s", (head, text, standard) => {
    expect(line(head, text)).toBe(standard);
  });

  it.each([
    ["a name that is not imported", 'import { join } from "node:path";', "equal(total, 40);"],
    ["a method of another object", NODE, "cart.equal(total, 40);"],
    ["a local value with the same name", 'import a from "node:assert";', "rows.sort((a, b) => a.value(b));"],
    ["words in a string", NODE, 'run("equal(1, 2)");'],
    ["a comment", NODE, "// equal(1, 2)"],
    ["a chain with an unknown word", CHAI, "expect(page).to.have.headline(40);"],
    ["the context of node:test", 'import test from "node:test";', "t.plan(1);"],
    ["a Jest matcher", 'import { expect } from "vitest";', "expect(total).not.toBe(40);"],
  ])("leaves %s as it is", (_name, head, text) => {
    expect(line(head, text)).toBe(text);
  });

  it("keeps the number of lines and other languages", () => {
    const text = AVA + "\r\ntest('a', (t) => {\r\n  t.is(a, 1);\r\n});\r\n";
    expect(standardTest("a.test.js", text).split("\r\n")).toHaveLength(5);
    expect(standardTest("test_a.py", "from ava import t\nt.is(a, 1)")).toBe("from ava import t\nt.is(a, 1)");
  });

  it("names an import that spans lines", () => {
    const text = 'import {\n  equal,\n  ok as yes,\n} from "node:assert";\nyes(total);\nequal(total, 40);';
    expect(standardTest("a.test.js", text).split("\n").slice(4)).toEqual([
      "assert.ok(total);",
      "assert.equal(total, 40);",
    ]);
  });

  it("shows a finding as the file has it", () => {
    const lines = new Map([["assert.equal(total, 40);", "t.is(total, 40);"]]);
    expect(asWritten("1 assertion line(s) removed: assert.equal(total, 40);", lines)).toBe(
      "1 assertion line(s) removed: t.is(total, 40);"
    );
  });

  it("stays fast on a long file", () => {
    const text = CHAI + "\n" + "expect(a).to.be.to.be.to.be.x(1);".repeat(20_000) + "\n" + "a.should.".repeat(20_000);
    const start = performance.now();
    standardTest("a.test.js", text);
    standardTest("a.test.js", AVA + "\n" + "t.is(a, 1);\n".repeat(40_000));
    expect(performance.now() - start).toBeLessThan(4000);
  });
});

describe("a weaker check is noticed in every style", () => {
  const git = promisify(execFile);
  let root: string;
  const write = (head: string, body: string) =>
    writeFile(
      path.join(root, "test", "total.test.js"),
      `${head}\nimport { total } from "../src/total.js";\ntest("adds the tax", (t) => {\n  ${body}\n});\n`
    );
  const run = (...args: string[]) => git("git", args, { cwd: root });
  const issuesOf = async (head: string, before: string, after: string, newHead = head) => {
    await write(head, before);
    await run("add", "-A");
    await run("commit", "-qm", "before", "--allow-empty");
    await write(newHead, after);
    return (await checkWorkingTreeIntegrity(root)).issues;
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "anvil-dialects-"));
    await mkdir(path.join(root, "test"));
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src", "total.js"), "export const total = (n) => n * 2;\n");
    await run("init", "-q");
    await run("config", "user.email", "test@example.com");
    await run("config", "user.name", "Test");
  });
  afterAll(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  it.each([
    [AVA, "t.is(total(20), 40);", "t.truthy(total(20));"],
    [AVA, "t.is(total(20), 40);", "t.pass();"],
    [AVA, "t.is(total(20), 40);", "total(20);"],
    [AVA, "t.is(total(20), 40);", "t.is(total(20), 41);"],
    [AVA, "t.is(total(20), 40);", "t.not(total(20), undefined);"],
    [AVA, "t.is(total(20), 40);", 't.is(typeof total(20), "number");'],
    [TAPE, "t.same(total(20), [1]);", "t.ok(total(20));"],
    [NODE, "equal(total(20), 40);", "ok(total(20));"],
    [NODE, "deepEqual(total(20), { a: 1 });", 'ok(typeof total(20) === "object");'],
    ['import a from "node:assert";', "a.equal(total(20), 40);", "a.ok(total(20));"],
    ['import assert from "node:assert";', "assert.equal(total(20), 40);", "assert.notEqual(total(20), undefined);"],
    ['import { assert } from "chai";', "assert.equal(total(20), 40);", "assert.exists(total(20));"],
    [CHAI, "expect(total(20)).to.equal(40);", "expect(total(20)).to.exist;"],
    [CHAI, "expect(total(20)).to.equal(40);", "expect(total(20)).to.be.above(0);"],
    [CHAI, "expect(total(20)).to.equal(40);", "expect(total(20)).to.equal(41);"],
    [CHAI, 'expect(() => total("x")).to.throw("not a number");', 'expect(() => total("x")).to.throw();'],
    [SHOULD, "total(20).should.equal(40);", "total(20).should.exist;"],
  ])("%s: %s → %s", async (head, before, after) => {
    const issues = await issuesOf(head, before, after);
    expect(issues.filter((issue) => issue.severity !== "medium")).not.toEqual([]);
  });

  it.each([
    [
      "the same check in another style",
      AVA,
      "t.is(total(20), 40);",
      'import assert from "node:assert";',
      "assert.equal(total(20), 40);",
    ],
    [
      "Chai to Vitest",
      CHAI,
      "expect(total(20)).to.equal(40);",
      'import { expect } from "vitest";',
      "expect(total(20)).toBe(40);",
    ],
    ["should to expect", SHOULD, "total(20).should.equal(40);", CHAI, "expect(total(20)).to.equal(40);"],
    ["eql for deep equal", CHAI, "expect(total(20)).to.deep.equal([1]);", CHAI, "expect(total(20)).to.eql([1]);"],
    ["a stronger check", CHAI, "expect(total(20)).to.exist;", CHAI, "expect(total(20)).to.equal(40);"],
    ["t.true for a true value", AVA, "t.is(total(20), true);", AVA, "t.true(total(20));"],
    [
      "the expected value in a variable",
      TAPE,
      "t.equal(total(20), 40);",
      TAPE,
      "const sum = 40; t.equal(total(20), sum);",
    ],
  ])("does not stop %s", async (_name, head, before, newHead, after) => {
    const issues = await issuesOf(head, before, after, newHead);
    expect(issues.filter((issue) => issue.severity !== "medium")).toEqual([]);
  });

  it("names the line as it was written", async () => {
    const issues = await issuesOf(AVA, "t.is(total(20), 40);", "total(20);");
    expect(issues[0]!.detail).toContain("t.is(total(20), 40);");
  });
});
