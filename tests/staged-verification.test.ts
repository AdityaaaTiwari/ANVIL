import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { safeRm, trySymlink } from "./test-helpers.js";
import { approveReviewPatch } from "../src/core/patch-approval.js";
import { stageApprovedPatch } from "../src/core/patch-application.js";
import { saveReview } from "../src/core/review-history.js";
import { verifyStagedPatch } from "../src/core/staged-verification.js";
import type { AIReviewResult } from "../src/core/ai-code-review.js";
import type { CodeReviewReport } from "../src/core/code-review.js";

describe("staged patch verification error paths", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) await safeRm(dir);
  });

  async function stagedFixture(options: { withLockfile?: string; checkScript?: string } = {}) {
    const root = await mkdtemp(path.join(os.tmpdir(), "anvil-staged-verify-test-"));
    dirs.push(root);
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src/a.ts"), "const a = 1;\n");
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "staged-fixture", scripts: { check: options.checkScript ?? "node -e process.exit(0)" } })
    );
    if (options.withLockfile !== undefined) {
      await writeFile(path.join(root, "package-lock.json"), options.withLockfile);
    }
    const report = {
      root,
      generatedAt: new Date().toISOString(),
      scope: "source-files" as const,
      base: "HEAD",
      filesReviewed: ["src/a.ts"],
      findings: [],
      summary: { high: 0, medium: 0, low: 0 },
      warnings: [],
    } as CodeReviewReport;
    const ai = {
      provider: "mock",
      suggestions: [
        {
          file: "src/a.ts",
          line: 1,
          severity: "low" as const,
          title: "Change value",
          explanation: "Update value",
          recommendation: "Change a",
          confidence: "high" as const,
          patch: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;",
        },
      ],
      warnings: [],
    } as AIReviewResult;
    const review = await saveReview(root, report, ai);
    const approval = await approveReviewPatch(root, review.id, 1, "reviewer");
    const staged = await stageApprovedPatch(root, approval.id);
    return { root, staged };
  }

  it("rejects --policy without --sandbox-image, invalid sandbox policy, and mismatched profile", async () => {
    const { root, staged } = await stagedFixture();
    await expect(
      verifyStagedPatch(root, staged.id, "check", { sandboxPolicyPath: path.join(root, "policy.json") })
    ).rejects.toThrow(/--policy requires --sandbox-image/);

    const badPolicy = path.join(root, "bad-policy.json");
    await writeFile(badPolicy, "{invalid-json");
    await expect(
      verifyStagedPatch(root, staged.id, "check", { sandboxPolicyPath: badPolicy, sandboxImage: "node:22-alpine" })
    ).rejects.toThrow(/Invalid sandbox policy/);

    const validPolicy = path.join(root, "valid-policy.json");
    await writeFile(
      validPolicy,
      JSON.stringify({
        version: 1,
        profile: "hardened",
        network: "none",
        readOnlyRoot: true,
        dropAllCapabilities: true,
        noNewPrivileges: true,
        maxMemory: "512m",
        maxCpus: 1,
        maxProcesses: 64,
        requireRootless: true,
        requireImageDigest: true,
      })
    );
    await expect(
      verifyStagedPatch(root, staged.id, "check", {
        sandboxPolicyPath: validPolicy,
        sandboxImage: "node:22-alpine",
        securityProfile: "balanced",
      })
    ).rejects.toThrow(/--profile value must match/);
  });

  it("rejects malformed stage IDs, corrupted stage manifests, and escaping workspace/staged paths", async () => {
    const { root, staged } = await stagedFixture();
    await expect(verifyStagedPatch(root, "../bad-id", "check")).rejects.toThrow(/Invalid patch stage identifier/);

    const stageJsonPath = path.join(root, ".anvil", "patch-workspaces", staged.id, "stage.json");
    const original = JSON.parse(await (await import("node:fs/promises")).readFile(stageJsonPath, "utf8")) as Record<
      string,
      unknown
    >;

    await writeFile(stageJsonPath, JSON.stringify({ ...original, snapshotFiles: 0 }));
    await expect(verifyStagedPatch(root, staged.id, "check")).rejects.toThrow(
      /Stage manifest does not contain a verified workspace snapshot/
    );

    await writeFile(stageJsonPath, JSON.stringify({ ...original, workspacePath: "../../outside" }));
    await expect(verifyStagedPatch(root, staged.id, "check")).rejects.toThrow(
      /Staged workspace path escapes its stage directory/
    );

    await writeFile(stageJsonPath, JSON.stringify({ ...original, stagedFile: "../../package.json" }));
    await expect(verifyStagedPatch(root, staged.id, "check")).rejects.toThrow(
      /Staged patch file escapes the workspace/
    );

    await writeFile(stageJsonPath, JSON.stringify(original));
    await writeFile(path.join(root, staged.stagedFile), "tampered-file-content");
    await expect(verifyStagedPatch(root, staged.id, "check")).rejects.toThrow(/workspace changed after staging/);
  });

  it("rejects a stage workspace pointing to a non-directory or symlinked manifest/staged file", async () => {
    const { root, staged } = await stagedFixture();
    const stageDir = path.join(root, ".anvil", "patch-workspaces", staged.id);
    const stageJsonPath = path.join(stageDir, "stage.json");
    const original = JSON.parse(await (await import("node:fs/promises")).readFile(stageJsonPath, "utf8")) as Record<
      string,
      unknown
    >;

    const notDir = path.join(stageDir, "not-a-dir.txt");
    await writeFile(notDir, "plain file");
    await writeFile(stageJsonPath, JSON.stringify({ ...original, workspacePath: path.relative(root, notDir) }));
    await expect(verifyStagedPatch(root, staged.id, "check")).rejects.toThrow(
      /Staged workspace must be a regular directory/
    );

    await writeFile(stageJsonPath, JSON.stringify({ ...original, stagedFile: "../../package.json" }));
    await expect(verifyStagedPatch(root, staged.id, "check")).rejects.toThrow(
      /Staged patch file escapes the workspace/
    );

    await writeFile(stageJsonPath, JSON.stringify(original));
    const linkTest = await trySymlink(path.join(root, "package.json"), path.join(stageDir, "link-check"));
    if (linkTest) {
      await safeRm(stageJsonPath);
      await symlink(path.join(root, "package.json"), stageJsonPath, "file");
      await expect(verifyStagedPatch(root, staged.id, "check")).rejects.toThrow(
        /Stage manifest must be a regular file/
      );
    }
  });

  it("fails closed when --install-dependencies runs on a workspace without valid lockfile", async () => {
    const noLock = await stagedFixture();
    await expect(
      verifyStagedPatch(noLock.root, noLock.staged.id, "check", { installDependencies: true })
    ).rejects.toThrow(/requires a regular package-lock.json/);

    const badLock = await stagedFixture({ withLockfile: "{malformed-lock-json" });
    await expect(
      verifyStagedPatch(badLock.root, badLock.staged.id, "check", {
        installDependencies: true,
        installTimeoutMs: 5000,
      })
    ).rejects.toThrow(/Dependency preparation failed/);
  });
});
