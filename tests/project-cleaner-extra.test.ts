import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  autoFixCodeContent,
  cleanProject,
  formatCleanReport,
  getProtectedMultilineLines,
  uninstallPrecommitHook,
  undoLastClean,
  type CleanResult,
} from "../src/core/project-cleaner.js";
import { safeRm } from "./test-helpers.js";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => safeRm(dir)));
});

async function workspace(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "anvil-cleaner-extra-"));
  dirs.push(dir);
  return dir;
}

describe("project-cleaner uncovered branches and self-healing verification", () => {
  it("classifies Python/Java/native/cache/coverage junk and handles empty directories", async () => {
    const root = await workspace();
    await mkdir(path.join(root, "obj"), { recursive: true });
    await mkdir(path.join(root, "coverage"), { recursive: true });
    await mkdir(path.join(root, "empty-leftover"), { recursive: true });

    await writeFile(path.join(root, "mod.pyc"), "pyc");
    await writeFile(path.join(root, "Main.class"), "cafebabe");
    await writeFile(path.join(root, "obj", "app.obj"), "obj");
    await writeFile(path.join(root, "pkg.test"), "go-test-bin");
    await writeFile(path.join(root, ".eslintcache"), "{}");
    await writeFile(path.join(root, "notes.bak"), "backup");

    const report = await cleanProject(root, { apply: false, checkOrphans: false });
    const paths = report.junkItems.map((i) => i.path);
    expect(paths).toContain("mod.pyc");
    expect(paths).toContain("Main.class");
    expect(paths).toContain("obj/app.obj");
    expect(paths).toContain("pkg.test");
    expect(paths).toContain(".eslintcache");
    expect(paths).toContain("notes.bak");
    expect(paths).toContain("coverage");
    expect(paths).toContain("empty-leftover");
  });

  it("protects TS multiline comments, Python single-quote docstrings, and Go raw strings", () => {
    const tsProtected = getProtectedMultilineLines("/* line 1   \nline 2   */\nconst a = 1;  \n", ".ts");
    expect(tsProtected.has(0)).toBe(true);
    expect(tsProtected.has(1)).toBe(true);
    expect(tsProtected.has(2)).toBe(false);

    const pyCode = "def fn():\n    # comment\n    s = '''keep   \n    \\'''more   \n    '''\n    x = 'a\\'b'   \n";
    const pyFixed = autoFixCodeContent(pyCode, "mod.py");
    expect(pyFixed.newContent).toContain("keep   \n");
    expect(pyFixed.newContent).toContain("x = 'a\\'b'\n");

    const goFixed = autoFixCodeContent("package main\nvar q = `raw   \nstring   `\nvar z = 1   \n", "main.go");
    expect(goFixed.newContent).toContain("`raw   \n");
    expect(goFixed.newContent).toContain("var z = 1\n");

    const pyStar = autoFixCodeContent("from pkg import *\n", "use.py");
    expect(pyStar.newContent).toContain("from pkg import *");
  });

  it("passes verification cleanly, rolls back on failing npm tests, and fails closed on unsupported testCommand", async () => {
    const noTests = await workspace();
    await writeFile(path.join(noTests, ".DS_Store"), "junk");
    const noSuiteRes = await cleanProject(noTests, { apply: true, verify: true, checkOrphans: false });
    expect(noSuiteRes.warnings.some((w) => w.includes("No automated test suite detected"))).toBe(true);

    const passing = await workspace();
    await writeFile(
      path.join(passing, "package.json"),
      JSON.stringify({ name: "ok-pkg", scripts: { test: 'node -e "process.exit(0)"' } })
    );
    await writeFile(path.join(passing, "stale.bak"), "old");
    const passRes = await cleanProject(passing, { apply: true, verify: true, checkOrphans: false });
    expect(passRes.verification?.passed).toBe(true);
    expect(passRes.verification?.rolledBack).toBe(false);
    await expect(stat(path.join(passing, "stale.bak"))).rejects.toThrow();

    const failing = await workspace();
    await writeFile(
      path.join(failing, "package.json"),
      JSON.stringify({ name: "fail-pkg", scripts: { test: 'node -e "process.exit(1)"' } })
    );
    const junk = path.join(failing, "stale.bak");
    await writeFile(junk, "restore-me");
    const failRes = await cleanProject(failing, { apply: true, verify: true, checkOrphans: false });
    expect(failRes.verification?.passed).toBe(false);
    expect(failRes.verification?.rolledBack).toBe(true);
    expect(await readFile(junk, "utf8")).toBe("restore-me");

    // Unsupported custom testCommand must fail closed and roll back rather than falsely claiming passed: true
    const customUnsupported = await workspace();
    const keepBak = path.join(customUnsupported, "keep.bak");
    await writeFile(keepBak, "must-restore");
    const unsupportedRes = await cleanProject(customUnsupported, {
      apply: true,
      verify: true,
      testCommand: "unsupported-runner",
      checkOrphans: false,
    });
    expect(unsupportedRes.verification?.passed).toBe(false);
    expect(unsupportedRes.verification?.rolledBack).toBe(true);
    expect(await readFile(keepBak, "utf8")).toBe("must-restore");
  });

  it("blocks path traversal in undo manifests and reports missing pre-commit hooks", async () => {
    const root = await workspace();
    const emptyHook = await uninstallPrecommitHook(root);
    expect(emptyHook.success).toBe(false);
    expect(emptyHook.detail).toContain("No pre-commit hook found");

    const backupId = "backup-traversal";
    const backupDir = path.join(root, ".anvil", "backups", backupId);
    await mkdir(backupDir, { recursive: true });
    await writeFile(
      path.join(backupDir, "manifest.json"),
      JSON.stringify({
        backupId,
        createdAt: "2026-11-29T00:00:00.000Z",
        modifiedFiles: [{ relPath: "../../outside.ts", backupRelative: "outside.ts" }],
        deletedFiles: [{ relPath: "../escape.bak", backupRelative: "escape.bak" }],
        deletedJunkDirs: [{ relPath: "../escape-dir", backupRelative: "escape-dir" }],
        deletedDirs: ["../outside-dir"],
      })
    );
    const undo = await undoLastClean(root, backupId);
    expect(undo.errors.some((e) => e.includes("Path traversal blocked for modified file"))).toBe(true);
    expect(undo.errors.some((e) => e.includes("Path traversal blocked for deleted file"))).toBe(true);
    expect(undo.errors.some((e) => e.includes("Path traversal blocked for deleted directory"))).toBe(true);
    expect(undo.errors.some((e) => e.includes("Path traversal blocked for empty directory"))).toBe(true);
  });

  it("formats truncated junk, code fixes, orphan files, warnings, and failed verification in formatCleanReport", () => {
    const sample: CleanResult = {
      root: "/tmp/proj",
      generatedAt: "2026-11-29T00:00:00.000Z",
      applied: true,
      dryRun: false,
      backupId: "backup-1",
      verification: {
        enabled: true,
        passed: false,
        rolledBack: true,
        command: "npm.cmd",
        error: "failed",
      },
      junkItems: Array.from({ length: 52 }, (_, i) => ({
        path: `tmp/file-${i}.bak`,
        absolutePath: `/tmp/proj/tmp/file-${i}.bak`,
        category: "cache",
        reason: "stale",
        sizeBytes: i === 0 ? 500 : 2 * 1024 * 1024,
        isDirectory: false,
      })),
      codeFixes: Array.from({ length: 32 }, (_, i) => ({
        file: `src/f${i}.ts`,
        type: "whitespace",
        detail: "trimmed",
        applied: true,
      })),
      orphanFiles: Array.from({ length: 22 }, (_, i) => ({
        file: `src/unused-${i}.ts`,
        lines: 20,
        reason: "unreferenced",
      })),
      stats: {
        junkFound: 52,
        junkDeleted: 0,
        bytesReclaimed: 1024 * 1024,
        codeFixesFound: 32,
        codeFixesApplied: 0,
        orphanFilesFound: 22,
      },
      warnings: ["Verification failed!"],
    };

    const md = formatCleanReport(sample);
    expect(md).toContain("FAILED -> AUTO-ROLLED BACK");
    expect(md).toContain("...and 2 more items.");
    expect(md).toContain("...and 2 more code fixes.");
    expect(md).toContain("...and 2 more unreferenced files.");
    expect(md).toContain("## Warnings");
  });
});
