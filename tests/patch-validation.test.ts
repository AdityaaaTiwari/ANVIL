import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { trySymlink } from "./test-helpers.js";
import { formatPatchValidation, validateReviewPatch } from "../src/core/patch-validation.js";
import type { ReviewRecord } from "../src/core/review-history.js";
const record = (patch: string): ReviewRecord => ({
  id: "review-00000000-0000-4000-8000-000000000000",
  createdAt: new Date().toISOString(),
  report: {
    root: "",
    generatedAt: "",
    scope: "source-files",
    base: "HEAD",
    filesReviewed: ["src/a.ts"],
    findings: [],
    summary: { high: 0, medium: 0, low: 0 },
    warnings: [],
  },
  ai: {
    provider: "mock",
    suggestions: [
      {
        file: "src/a.ts",
        line: 2,
        severity: "low",
        title: "Change value",
        explanation: "x",
        recommendation: "x",
        confidence: "medium",
        patch,
      },
    ],
    warnings: [],
  },
});
describe("patch validation", () => {
  let root = "";
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });
  it("accepts a single-file patch whose context matches without editing the file", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-patch-"));
    await mkdir(path.join(root, "src"));
    const file = path.join(root, "src/a.ts");
    await writeFile(file, "const a = 1;\nconst b = 2;\n");
    const patch = "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;";
    const result = await validateReviewPatch(root, record(patch), 1);
    expect(result.status).toBe("applicable");
    expect(await (await import("node:fs/promises")).readFile(file, "utf8")).toContain("const b = 2;");
  });
  it("marks stale context instead of applying a patch", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-patch-"));
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src/a.ts"), "const a = 9;\nconst b = 2;\n");
    const patch = "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;";
    expect((await validateReviewPatch(root, record(patch), 1)).status).toBe("stale");
  });
  it("rejects a patch that targets a different file", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-patch-"));
    expect(
      (await validateReviewPatch(root, record("--- a/other.ts\n+++ b/other.ts\n@@ -1 +1 @@\n-old\n+new"), 1)).status
    ).toBe("invalid");
  });
  it("rejects a symlink target even when its destination is inside the project", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-patch-"));
    await mkdir(path.join(root, "src"));
    const outside = path.join(root, "outside.ts");
    await writeFile(outside, "const a = 1;");
    if (!(await trySymlink(outside, path.join(root, "src/a.ts")))) return;
    const patch = "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2";
    expect((await validateReviewPatch(root, record(patch), 1)).status).toBe("invalid");
  });
  it("rejects a patch whose target traverses a symlinked parent directory", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-patch-"));
    const outside = path.join(root, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "a.ts"), "const a = 1;");
    if (!(await trySymlink(outside, path.join(root, "src"), "dir"))) return;
    const patch = "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2";
    expect((await validateReviewPatch(root, record(patch), 1)).status).toBe("invalid");
  });

  it("rejects out-of-range suggestions, path traversal, and missing patches", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-patch-"));
    const invalidZero = await validateReviewPatch(root, record(""), 0);
    expect(invalidZero).toMatchObject({ status: "invalid", reason: expect.stringContaining("positive, one-based") });

    const missingIndex = await validateReviewPatch(root, record(""), 9);
    expect(missingIndex).toMatchObject({ status: "invalid", reason: expect.stringContaining("does not exist") });

    const traversal = record("--- a/../escape.ts\n+++ b/../escape.ts\n@@ -1 +1 @@\n-a\n+b");
    traversal.ai!.suggestions[0]!.file = "../escape.ts";
    expect(await validateReviewPatch(root, traversal, 1)).toMatchObject({
      status: "invalid",
      reason: expect.stringContaining("escapes the project directory"),
    });

    const noPatch = record("");
    delete noPatch.ai!.suggestions[0]!.patch;
    expect(await validateReviewPatch(root, noPatch, 1)).toMatchObject({
      status: "invalid",
      reason: expect.stringContaining("no validated patch proposal"),
    });
  });

  it("rejects malformed unified diffs and accepts no-newline markers", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-patch-"));
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src/a.ts"), "const a = 1;");

    const multiFile =
      "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n--- a/src/b.ts\n+++ b/src/b.ts\n@@ -1 +1 @@\n-c\n+d";
    expect((await validateReviewPatch(root, record(multiFile), 1)).reason).toContain("Multi-file patches");

    const stray = "--- a/src/a.ts\n+++ b/src/a.ts\nstray content\n@@ -1 +1 @@\n-a\n+b";
    expect((await validateReviewPatch(root, record(stray), 1)).reason).toContain("outside a unified-diff hunk");

    const badPrefix = "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n? invalid";
    expect((await validateReviewPatch(root, record(badPrefix), 1)).reason).toContain("Unsupported unified-diff line");

    const noHunks = "--- a/src/a.ts\n+++ b/src/a.ts";
    expect((await validateReviewPatch(root, record(noHunks), 1)).reason).toContain("No unified-diff hunks");

    const wrongCounts = "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,4 +1,4 @@\n-const a = 1;\n+const a = 2;";
    expect((await validateReviewPatch(root, record(wrongCounts), 1)).reason).toContain("declared line counts");

    const noNewline =
      "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-const a = 1;\n\\ No newline at end of file\n+const a = 2;\n\\ No newline at end of file";
    const ok = await validateReviewPatch(root, record(noNewline), 1);
    expect(ok.status).toBe("applicable");
  });

  it("handles missing files, non-file targets, out-of-bounds hunks and report formatting", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-patch-"));
    const patch = "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;";
    const missing = await validateReviewPatch(root, record(patch), 1);
    expect(missing.status).toBe("stale");
    expect(missing.reason).toContain("missing");

    await writeFile(path.join(root, "src"), "file blocking dir");
    const parentIsFile = await validateReviewPatch(root, record(patch), 1);
    expect(parentIsFile).toMatchObject({ status: "stale", reason: expect.stringContaining("not a directory") });

    await rm(path.join(root, "src"), { force: true });
    await mkdir(path.join(root, "src/a.ts"), { recursive: true });
    const targetIsDir = await validateReviewPatch(root, record(patch), 1);
    expect(targetIsDir).toMatchObject({ status: "invalid", reason: expect.stringContaining("regular file") });

    await rm(path.join(root, "src/a.ts"), { recursive: true, force: true });
    await writeFile(path.join(root, "src/a.ts"), "line1\n");
    const outOfBounds = "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -99,1 +99,1 @@\n-line99\n+line99b";
    expect(await validateReviewPatch(root, record(outOfBounds), 1)).toMatchObject({
      status: "stale",
      reason: expect.stringContaining("overlap or fall outside"),
    });

    const formatted = formatPatchValidation({ ...targetIsDir, file: "" });
    expect(formatted).toContain("- File: (unknown)");
    expect(formatted).toContain("- Status: INVALID");
    expect(formatted).toContain("No source files were modified.");
  });
});
