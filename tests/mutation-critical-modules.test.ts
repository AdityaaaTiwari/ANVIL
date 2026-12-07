import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { evaluateCommand, evaluateToolUse, type HarnessHookConfig } from "../src/core/harness-hooks.js";
import { loadPermissionPolicy, validatePermissionPolicy } from "../src/core/permission-policy.js";
import { checkIntegrity, scriptsOf, withoutLiterals } from "../src/core/verified-loop.js";
import {
  assertWorkspacePathAllowed,
  listWorkspaceDirectory,
  readWorkspaceFile,
} from "../src/core/workspace-browser.js";
import { executeWorkspaceAgentTool, type WorkspaceToolAuditEvent } from "../src/core/workspace-tool-broker.js";
import { createWorkspaceResolver } from "../src/mcp/workspace-path.js";
import { safeRm, trySymlink } from "./test-helpers.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function baseHookConfig(overrides: Partial<HarnessHookConfig> = {}): HarnessHookConfig {
  return {
    guard: { enabled: true, allow: [], rules: [] },
    configGuard: { enabled: true, protectQualityConfig: true },
    verifyOnStop: { scripts: [], timeoutMs: 180_000, coChangeRules: [] },
    sessionContext: { enabled: true, maxTokens: 900 },
    promptGuard: { enabled: true },
    jitSkills: { enabled: true, maxTokens: 900, maxSkills: 3 },
    autoHandoff: { enabled: true },
    cost: { enabled: true, pricing: {} },
    ...overrides,
  };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => safeRm(dir)));
});

describe("mutation killers: harness-hooks Guard rules", () => {
  it("handles command splitting, quoted/escaped tokens, build-dir allowlist, and invalid allow regexes", () => {
    // Escaped quotes inside double-quoted command part and separators (; \n && || |)
    expect(evaluateCommand('echo "a\\"b"; ls | cat && true || echo done\nnpm test').decision).toBe("allow");

    // Safe build directory cleanups allowed without prompt (quoted, ./ prefix, double-dash, subpaths, egg-info)
    expect(evaluateCommand('rm -rf "./dist" "pkg/build" -- coverage/*.egg-info dist/').decision).toBe("ask"); // dist/ trailing slash MUST ask (symlink safety)
    expect(evaluateCommand('rm -rf ./dist "coverage" my.egg-info').decision).toBe("allow");
    expect(evaluateCommand("rm -rf /tmp/anvil-work_1/out").decision).toBe("allow");
    expect(evaluateCommand("rm -rf $TMPDIR/cache ${RUNNER_TEMP}/artifacts").decision).toBe("allow");

    // Unsafe rm -rf targets must NOT bypass via build-dir allowlist
    expect(evaluateCommand("rm -rf /tmp/").decision).toBe("ask");
    expect(evaluateCommand("rm -rf /tmp/../etc").decision).toBe("ask");
    expect(evaluateCommand("rm -rf ../").decision).toBe("deny");
    expect(evaluateCommand('rm -rf ""').decision).toBe("ask");
    expect(evaluateCommand("rm -rf").decision).toBe("ask");
    expect(evaluateCommand("rm -rf dist\\sub").decision).toBe("ask");
    expect(evaluateCommand("rm -rf $UNKNOWN_DIR/dist").decision).toBe("ask");
    expect(evaluateCommand("rm -rf *").decision).toBe("ask");
    expect(evaluateCommand("rm -rf /etc/").decision).toBe("deny");
    expect(evaluateCommand("rm -rf /etc/foo").decision).toBe("ask");
    expect(evaluateCommand("rm -rf dist && rm -rf src").decision).toBe("ask");

    // Multiline line continuation is normalized
    expect(evaluateCommand("rm -rf \\\n /").decision).toBe("deny");

    // Invalid regex in allow list is safely ignored while still enforcing rules
    expect(evaluateCommand("rm -rf /", ["[unclosed"]).decision).toBe("deny");
    expect(evaluateCommand("git push --force origin feat", ["^git push"]).decision).toBe("allow");
  });

  it("enforces evaluateToolUse across guard.enabled, notebook_path, path, protectQualityConfig, and .pub reads", async () => {
    const root = await makeTempDir("anvil-guard-mut-");
    const outside = await makeTempDir("anvil-guard-out-");

    // Guard disabled permits everything
    expect(
      evaluateToolUse(
        root,
        "Bash",
        { command: "rm -rf /" },
        baseHookConfig({ guard: { enabled: false, allow: [], rules: [] } })
      ).decision
    ).toBe("allow");

    // notebook_path & path fallbacks
    expect(
      evaluateToolUse(root, "NotebookEdit", { notebook_path: path.join(outside, "n.ipynb") }, baseHookConfig()).ruleId
    ).toBe("GUARD-WRITE-OUTSIDE");
    expect(evaluateToolUse(root, "Edit", { path: path.join(root, ".git", "HEAD") }, baseHookConfig()).ruleId).toBe(
      "GUARD-GIT-INTERNALS"
    );
    expect(evaluateToolUse(root, "Write", { file_path: path.join(root, ".env.local") }, baseHookConfig()).ruleId).toBe(
      "GUARD-SECRET-WRITE"
    );
    expect(
      evaluateToolUse(root, "Write", { file_path: path.join(root, ".anvil", "permissions.json") }, baseHookConfig())
        .ruleId
    ).toBe("GUARD-AGENT-CONFIG");

    // protectQualityConfig toggle
    expect(
      evaluateToolUse(root, "Edit", { file_path: path.join(root, "eslint.config.js") }, baseHookConfig()).ruleId
    ).toBe("GUARD-QUALITY-CONFIG");
    expect(
      evaluateToolUse(
        root,
        "Edit",
        { file_path: path.join(root, "eslint.config.js") },
        baseHookConfig({ configGuard: { enabled: true, protectQualityConfig: false } })
      ).decision
    ).toBe("allow");

    // Public key Read allowed, private key Read asks
    expect(evaluateToolUse(root, "Read", { path: path.join(root, "id_ed25519.pub") }, baseHookConfig()).decision).toBe(
      "allow"
    );
    expect(evaluateToolUse(root, "Read", { path: path.join(root, "id_ed25519") }, baseHookConfig()).ruleId).toBe(
      "GUARD-SECRET-READ"
    );
    expect(evaluateToolUse(root, "Read", {}, baseHookConfig()).decision).toBe("allow");
  });
});

describe("mutation killers: verified-loop integrity checks", () => {
  it("covers scriptsOf and withoutLiterals edge cases", () => {
    expect(scriptsOf(undefined)).toBe(scriptsOf("{}"));
    expect(scriptsOf("{ invalid")).toBe("invalid");
    expect(scriptsOf(JSON.stringify({ vitest: { exclude: [] } }))).not.toBe(scriptsOf("{}"));

    expect(withoutLiterals("const r = /a\\/b[c/d]/g; // keep")).toBe("const r = //g; // keep");
    expect(withoutLiterals("return /foo/i;")).toBe("return /foo/i;".replace("foo", ""));
    expect(withoutLiterals("const x = a / b / c;")).toBe("const x = a / b / c;");
    expect(withoutLiterals("py = r'secret_skip' + don't")).toBe("py = r'' + don't");
    expect(withoutLiterals("const y = 1; # comment")).toBe("const y = 1; # comment");
    expect(withoutLiterals("#[allow(dead_code)]")).toBe("#[allow(dead_code)]");
  });

  it("detects moved tests, moved assertions vs deleted assertions, snapshots, pyproject sections, workflows, and check files", async () => {
    const root = await makeTempDir("anvil-integrity-mut-");
    await mkdir(path.join(root, "tests", "__snapshots__"), { recursive: true });
    await mkdir(path.join(root, "src"), { recursive: true });
    await mkdir(path.join(root, ".github", "workflows"), { recursive: true });

    await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "int", scripts: { test: "vitest" } }));
    await writeFile(
      path.join(root, "pyproject.toml"),
      "[project]\nname='x'\n[tool.pytest.ini_options]\nminversion='8.0'\n"
    );
    await writeFile(path.join(root, ".github", "workflows", "ci.yml"), "name: ci\n");
    await writeFile(path.join(root, "tests", "a.test.js"), "expect(1 + 1).toBe(2);\nexpect(2 + 2).toBe(4);\n");
    await writeFile(path.join(root, "tests", "b.test.js"), "expect(3 + 3).toBe(6);\n");
    await writeFile(path.join(root, "tests", "__snapshots__", "a.snap"), "snap v1\n");
    await writeFile(path.join(root, "src", "check.js"), "export const ok = true;\n");
    await writeFile(path.join(root, "docs.md"), "Ignore eslint-disable in markdown\n");

    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, shell: false, stdio: "ignore" });
    git("init", "-q");
    git("config", "user.email", "anvil@example.com");
    git("config", "user.name", "ANVIL");
    git("add", "-A");
    git("commit", "-qm", "init");

    // Baseline check
    const start = {
      head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
      packageScripts: scriptsOf(JSON.stringify({ name: "int", scripts: { test: "vitest" } })),
      checkFiles: new Map<string, string | undefined>([["src/check.js", "old-hash"]]),
    };

    // 1. Move test file out of test suite + modify tracked snapshot + edit pyproject tool section + edit CI + edit check file + markdown prose suppression
    git("mv", "tests/b.test.js", "src/moved_away.js");
    await writeFile(path.join(root, "tests", "__snapshots__", "a.snap"), "snap v2\n");
    await writeFile(path.join(root, "tests", "__snapshots__", "untracked.snap"), "new\n");
    await writeFile(
      path.join(root, "pyproject.toml"),
      "[project]\nname='x'\n[tool.pytest.ini_options]\naddopts='-k not slow'\n"
    );
    await writeFile(path.join(root, ".github", "workflows", "ci.yml"), "name: changed\n");
    await writeFile(path.join(root, "docs.md"), "/* eslint-disable */\n");

    // 2. Move assertion from a.test.js to a new test c.test.js, comment out another assertion, add file-wide suppression in new test file
    await writeFile(path.join(root, "tests", "a.test.js"), "// expect(1 + 1).toBe(2);\n/* open block\n");
    await writeFile(
      path.join(root, "tests", "c.test.js"),
      "/* eslint-disable */\nexpect(2 + 2).toBe(4);\nexpect(true).toBeTruthy();\n"
    );

    const res = await checkIntegrity(root, start);
    const kinds = new Set(res.issues.map((i) => i.kind));
    expect(kinds.has("deleted-test")).toBe(true);
    expect(kinds.has("snapshot")).toBe(true);
    expect(res.issues.filter((i) => i.kind === "snapshot").map((i) => i.file)).toEqual(["tests/__snapshots__/a.snap"]);
    expect(kinds.has("quality-config")).toBe(true);
    expect(kinds.has("ci-workflow")).toBe(true);
    expect(kinds.has("check-file")).toBe(true);
    expect(kinds.has("suppression")).toBe(true);
    expect(res.issues.some((i) => i.file === "docs.md")).toBe(false);
    expect(res.issues.some((i) => i.file === "tests/a.test.js" && i.kind === "weakened-test")).toBe(true);
  });
});

describe("mutation killers: path safety (workspace-browser & mcp workspace-path)", () => {
  it("enforces traversal, hidden paths, extensions, file-size boundary, NUL binary check, and symlinks", async () => {
    const root = await makeTempDir("anvil-ws-browser-");
    const outside = await makeTempDir("anvil-ws-outside-");
    await mkdir(path.join(root, "sub", "nested"), { recursive: true });
    await writeFile(path.join(root, "sub", "nested", "ok.ts"), "export const x = 1;\n");
    await writeFile(path.join(root, "sub", "empty.bin.txt"), "hi\u0000there");
    await writeFile(path.join(root, "sub", "exact.txt"), "a".repeat(128 * 1024));
    await writeFile(path.join(root, "sub", "toobig.txt"), "a".repeat(128 * 1024 + 1));
    await writeFile(path.join(root, "sub", "secret.key"), "private");
    await writeFile(path.join(root, "sub", "key.ts"), "export const keyName = 1;\n");
    await writeFile(path.join(outside, "leak.txt"), "secret");
    await mkdir(path.join(outside, "dir"), { recursive: true });
    await writeFile(path.join(outside, "dir", "inside.txt"), "secret");

    // Windows backslash normalization + nested parent calculation
    const okRead = await readWorkspaceFile(root, "sub\\nested\\ok.ts");
    expect(okRead.content).toContain("export const x");
    const nestedDir = await listWorkspaceDirectory(root, "sub\\nested");
    expect(nestedDir.parent).toBe("sub");
    const topSub = await listWorkspaceDirectory(root, "sub");
    expect(topSub.parent).toBe("");
    const rootDir = await listWorkspaceDirectory(root, "");
    expect(rootDir.parent).toBeNull();

    // Directory vs file checks
    await expect(listWorkspaceDirectory(root, "sub/nested/ok.ts")).rejects.toThrow("not a directory");
    expect(() => assertWorkspacePathAllowed("sub/.hidden/ok.ts")).toThrow("Hidden or excluded");
    expect(() => assertWorkspacePathAllowed("sub/my.key")).toThrow("Sensitive workspace paths");
    expect(() => assertWorkspacePathAllowed("sub/key.ts")).not.toThrow();

    // Size & binary & extension bounds
    expect((await readWorkspaceFile(root, "sub/exact.txt")).size).toBe(128 * 1024);
    await expect(readWorkspaceFile(root, "sub/toobig.txt")).rejects.toThrow("128 KiB");
    await expect(readWorkspaceFile(root, "sub/empty.bin.txt")).rejects.toThrow("Binary");
    await expect(readWorkspaceFile(root, "sub/secret.key")).rejects.toThrow("Sensitive");

    // Directory symlink/junction traversal in both workspace-browser and createWorkspaceResolver
    const linkType = process.platform === "win32" ? "junction" : "dir";
    const linkedDir = path.join(root, "dirlink");
    if (await trySymlink(path.join(outside, "dir"), linkedDir, linkType)) {
      await expect(listWorkspaceDirectory(root, "dirlink")).rejects.toThrow(/Symbolic links/);
      await expect(readWorkspaceFile(root, "dirlink/inside.txt")).rejects.toThrow(/Symbolic links/);
      const resolver = createWorkspaceResolver(root);
      await expect(resolver("dirlink")).rejects.toThrow(/Symbolic links/);
      await expect(resolver("dirlink\\inside.txt")).rejects.toThrow(/Symbolic links/);
    }

    // createWorkspaceResolver boundaries: drive letter, backslashes, length=500 vs 501, regular file
    const resolver = createWorkspaceResolver(root);
    await expect(resolver("C:foo")).rejects.toThrow("workspace-relative");
    await expect(resolver(path.join("sub", "nested"))).resolves.toBe(path.join(await resolver("."), "sub", "nested"));
    await expect(resolver("sub\\nested")).resolves.toBe(path.join(await resolver("."), "sub", "nested"));
    await expect(resolver("sub/nested/ok.ts")).rejects.toThrow("must be a directory");
    await expect(resolver("a".repeat(501))).rejects.toThrow("workspace-relative");
    // A 500-char path passes the length check (<= 500); it then fails on the filesystem instead
    // (ENOENT, or ENAMETOOLONG where one path segment may not exceed 255 bytes, e.g. Linux).
    const atLimit = await resolver("a".repeat(500)).then(
      () => "",
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    );
    expect(atLimit).toMatch(/ENOENT|no such file|ENAMETOOLONG|name too long/);
    expect(atLimit).not.toContain("workspace-relative");
  });
});

describe("mutation killers: MCP permission policy & workspace tool broker", () => {
  it("validates permission policy limits, IDs, extra keys, size limits, and symlinked .anvil dir", async () => {
    expect(() => validatePermissionPolicy(null)).toThrow("JSON object");
    expect(() => validatePermissionPolicy([])).toThrow("JSON object");
    expect(() => validatePermissionPolicy({ version: 2, mode: "restricted", allowedTools: [] })).toThrow("version");
    expect(() => validatePermissionPolicy({ version: 1, mode: "open", allowedTools: [] })).toThrow("mode");
    expect(() => validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: "read-file" })).toThrow(
      "allowedTools"
    );
    expect(() =>
      validatePermissionPolicy({
        version: 1,
        mode: "restricted",
        allowedTools: Array.from({ length: 33 }, (_, i) => `tool-${i}`),
      })
    ).toThrow("32");
    expect(
      validatePermissionPolicy({
        version: 1,
        mode: "restricted",
        allowedTools: Array.from({ length: 32 }, (_, i) => `tool-${i}`),
      }).allowedTools
    ).toHaveLength(32);
    expect(() => validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: ["read-file!"] })).toThrow(
      "allowedTools"
    );
    expect(() =>
      validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: [], unknownKey: true })
    ).toThrow("unsupported");

    const root = await makeTempDir("anvil-perm-mut-");
    const anvilDir = path.join(root, ".anvil");
    await mkdir(anvilDir, { recursive: true });
    // Exact 16 KiB succeeds; 16 KiB + 1 fails
    const baseDoc = JSON.stringify({ version: 1, mode: "restricted", allowedTools: ["read-file"] });
    const exact16k = baseDoc + " ".repeat(16 * 1024 - baseDoc.length);
    await writeFile(path.join(anvilDir, "permissions.json"), exact16k, "utf8");
    expect((await loadPermissionPolicy(root)).mode).toBe("restricted");
    await writeFile(path.join(anvilDir, "permissions.json"), exact16k + " ", "utf8");
    await expect(loadPermissionPolicy(root)).rejects.toThrow("16 KiB");

    // Symlinked .anvil directory rejected
    const outside = await makeTempDir("anvil-perm-out-");
    await rm(anvilDir, { recursive: true, force: true });
    if (await trySymlink(outside, anvilDir, process.platform === "win32" ? "junction" : "dir")) {
      await expect(loadPermissionPolicy(root)).rejects.toThrow("real directory");
    }
  });

  it("enforces mode, allowlist, audit events, input boundaries, and limits in workspace-tool-broker", async () => {
    const root = await makeTempDir("anvil-broker-mut-");
    await writeFile(path.join(root, "alpha.ts"), "export const alphaTarget = 42;\nexport const betaTarget = 99;\n");

    const events: WorkspaceToolAuditEvent[] = [];
    const onAudit = (e: WorkspaceToolAuditEvent) => {
      events.push(e);
    };

    // Unknown tool
    await expect(
      executeWorkspaceAgentTool(root, { version: 1, mode: "restricted", allowedTools: ["list-files"] }, "unknown", {})
    ).rejects.toThrow("Unknown workspace tool");

    // Denied by mode even when allowedTools includes tool
    await expect(
      executeWorkspaceAgentTool(
        root,
        { version: 1, mode: "proposal-only", allowedTools: ["list-files"] },
        "list-files",
        {},
        { onAudit }
      )
    ).rejects.toThrow("denied");
    expect(events.at(-1)).toMatchObject({ allowed: false, outcome: "denied" });

    // Denied by restricted policy when tool is missing from allowedTools
    await expect(
      executeWorkspaceAgentTool(
        root,
        { version: 1, mode: "restricted", allowedTools: ["read-file"] },
        "list-files",
        {},
        { onAudit }
      )
    ).rejects.toThrow("denied");

    const allPolicy = {
      version: 1 as const,
      mode: "restricted" as const,
      allowedTools: ["list-files", "read-file", "search-code"],
    };

    // Invalid input objects
    await expect(executeWorkspaceAgentTool(root, allPolicy, "list-files", null, { onAudit })).rejects.toThrow("object");
    expect(events.at(-1)).toMatchObject({ allowed: true, outcome: "error" });
    await expect(executeWorkspaceAgentTool(root, allPolicy, "list-files", [])).rejects.toThrow("object");

    // list-files relativePath validation
    await expect(executeWorkspaceAgentTool(root, allPolicy, "list-files", { relativePath: 123 })).rejects.toThrow(
      "500 characters"
    );
    await expect(
      executeWorkspaceAgentTool(root, allPolicy, "list-files", { relativePath: "x".repeat(501) })
    ).rejects.toThrow("500 characters");

    // read-file validation + success audit
    await expect(executeWorkspaceAgentTool(root, allPolicy, "read-file", { relativePath: "" })).rejects.toThrow(
      "read-file requires"
    );
    await expect(
      executeWorkspaceAgentTool(root, allPolicy, "read-file", { relativePath: "x".repeat(501) })
    ).rejects.toThrow("read-file requires");
    await executeWorkspaceAgentTool(root, allPolicy, "read-file", { relativePath: "alpha.ts" }, { onAudit });
    expect(events.at(-1)).toMatchObject({ tool: "read-file", allowed: true, outcome: "success" });

    // search-code query + limit boundaries
    await expect(executeWorkspaceAgentTool(root, allPolicy, "search-code", { query: " a " })).rejects.toThrow(
      "2 and 120"
    );
    await expect(executeWorkspaceAgentTool(root, allPolicy, "search-code", { query: "a".repeat(121) })).rejects.toThrow(
      "2 and 120"
    );
    await expect(
      executeWorkspaceAgentTool(root, allPolicy, "search-code", { query: "alpha", limit: 0 })
    ).rejects.toThrow("1 to 20");
    await expect(
      executeWorkspaceAgentTool(root, allPolicy, "search-code", { query: "alpha", limit: 21 })
    ).rejects.toThrow("1 to 20");
    await expect(
      executeWorkspaceAgentTool(root, allPolicy, "search-code", { query: "alpha", limit: 1.5 })
    ).rejects.toThrow("1 to 20");
    await executeWorkspaceAgentTool(root, allPolicy, "search-code", { query: "al", limit: 1 }, { onAudit });
    await executeWorkspaceAgentTool(root, allPolicy, "search-code", { query: "alphaTarget", limit: 20 });
    await executeWorkspaceAgentTool(root, allPolicy, "search-code", { query: "alphaTarget" });
    expect(events.at(-1)?.outcome).toBe("success");
  });
});
