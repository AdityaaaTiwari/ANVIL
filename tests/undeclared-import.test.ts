import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkWorkingTreeIntegrity } from "../src/core/integrity/check.js";
import { packageOf } from "../src/core/integrity/undeclared.js";

let root: string;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", "-c", "core.autocrlf=false", ...args], {
    cwd: root,
    encoding: "utf8",
  });
const put = async (files: Record<string, string>) => {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
};
const commit = () => {
  git("add", "-A");
  git("commit", "-qm", "base");
};
const found = async () =>
  (await checkWorkingTreeIntegrity(root)).issues
    .filter((i) => i.kind === "undeclared-import")
    .map((i) => [i.detail.split(" ")[0], i.severity ?? "high"]);

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-undeclared-")));
  git("init", "-qb", "main");
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("JavaScript", () => {
  beforeEach(async () => {
    await put({
      "package.json":
        '{"name":"app","dependencies":{"zod":"4"},"devDependencies":{"vitest":"5"},"imports":{"alias":"./x.js"}}',
      "package-lock.json": '{"packages":{"node_modules/zod":{},"node_modules/hoisted":{}}}',
      "src/old.js": 'import x from "used-already";\n',
      "packages/ui/package.json": '{"name":"@app/ui"}',
      "src/lib/a.js": "",
    });
    commit();
  });
  it.each([
    'import left from "left-padd-utils";',
    'import "left-padd-utils/style.css";',
    'export { a } from "left-padd-utils";',
    'const { a } = require("left-padd-utils");',
    'import a, { b } from "left-padd-utils/sub";',
  ])("stops an invented name: %s", async (line) => {
    await put({ "src/a.ts": line + "\n" });
    expect(await found()).toEqual([["left-padd-utils", "high"]]);
  });
  it("reads an import over several lines", async () => {
    await put({ "src/a.ts": 'import {\n  a,\n  b,\n} from "@made/up";\n' });
    expect(await found()).toEqual([["@made/up", "high"]]);
  });
  it("asks about a package that is only there because of another", async () => {
    await put({ "src/a.ts": 'import h from "hoisted";\n' });
    expect(await found()).toEqual([["hoisted", "medium"]]);
  });
  it.each([
    'import { z } from "zod";',
    'import { z } from "zod/v4";',
    'import fs from "fs/promises";',
    'import fs from "node:fs";',
    'import a from "./b.js";',
    'import a from "@/b";',
    'import a from "~/b";',
    'import a from "#b";',
    'import a from "virtual:pages";',
    'import a from "https://x.example/a.js";',
    'import a from "alias";',
    'import ui from "@app/ui";',
    'import x from "used-already";',
    'import a from "src/lib/a";',
    'import a from "lib/a";',
    'import type { A } from "only-types";',
    '// import a from "nope";',
    '  const a = require("optional-thing");',
    'const text = "import a from nope";',
  ])("accepts %s", async (line) => {
    await put({ "src/a.ts": line + "\n" });
    expect(await found()).toEqual([]);
  });
  it("accepts a package that the change adds, and the settings of a bundler", async () => {
    await put({ "src/a.ts": 'import a from "brand-new";\nimport b from "theme/x";\n' });
    expect(await found()).toHaveLength(2);
    await put({
      "package.json": '{"name":"app","dependencies":{"brand-new":"1"}}',
      "vite.config.ts": 'export default { resolve: { alias: { theme: "/t" } } };\n',
    });
    expect(await found()).toEqual([]);
  });
  it("says nothing without a package.json", async () => {
    await rm(path.join(root, "package.json"));
    await put({ "src/a.ts": 'import a from "nope";\n' });
    expect(await found()).toEqual([]);
  });
});

describe("Python", () => {
  beforeEach(async () => {
    await put({
      "pyproject.toml": '[project]\nname = "app"\ndependencies = ["PyYAML", "scikit-learn", "python-dotenv"]\n',
      "app/__init__.py": "",
      "app/models.py": "",
      "app/old.py": "import used_already\n",
    });
    commit();
  });
  it.each(["import fastjsonx", "from fastjsonx.core import a"])("asks about %s", async (line) => {
    await put({ "app/a.py": line + "\n" });
    expect(await found()).toEqual([["fastjsonx", "medium"]]);
  });
  it.each([
    "import json",
    "import yaml",
    "from sklearn.svm import SVC",
    "from dotenv import load_dotenv",
    "from app import models",
    "import models",
    "from . import models",
    "import used_already",
    "    import lazy_thing",
    "import pytest",
  ])("accepts %s", async (line) => {
    await put({ "app/a.py": line + "\n" });
    expect(await found()).toEqual([]);
  });
});

it("finds the package in an import path", () => {
  expect(packageOf("a/b/c")).toBe("a");
  expect(packageOf("@a/b/c")).toBe("@a/b");
  for (const path of ["./a", "../a", "/a", "#a", "@/a", "node:fs", "fs", "a!b", "", "a?raw"])
    expect(packageOf(path)).toBeUndefined();
});
