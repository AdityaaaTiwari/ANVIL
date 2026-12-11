import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import { evaluateCommand, evaluateToolUse, runHarnessHook } from "../src/core/harness-hooks.js";

const { lookup } = vi.hoisted(() => ({
  lookup: vi.fn<(file: string) => string | undefined>(),
}));

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    realpathSync: Object.assign((...args: Parameters<typeof fs.realpathSync>) => fs.realpathSync(...args), {
      native: (
        file: Parameters<typeof fs.realpathSync.native>[0],
        options?: Parameters<typeof fs.realpathSync.native>[1]
      ) => (typeof file === "string" ? lookup(file) : undefined) ?? fs.realpathSync.native(file, options),
    }),
  };
});

it("preserves quoted cleanup operands and examines every command in a chain", () => {
  for (const command of [
    'rm -rf "release notes/dist"',
    "rm -rf 'release notes/dist'",
    'rm -rf "release; notes/dist"',
    "rm -rf 'release | notes/dist'",
    'rm -rf "release && notes/dist"',
    'printf "finished \\"build\\""; rm -rf "release notes/dist"',
    "rm -rf dist; rm -rf target",
    "rm -rf dist\nrm -rf target",
    "rm -rf dist   ||   rm -rf target",
    "rm -rf dist   &&   rm -rf target",
    "rm -rf dist | cat",
  ])
    expect(evaluateCommand(command), command).toEqual({ decision: "allow" });

  for (const command of [
    "rm -rf -- dist -scratch",
    "rm -rf -- dist --",
    "rm -rf ~/project/dist",
    "rm -rf /var/tmp/project/dist",
    "rm -rf $WORKSPACE/project/dist",
    "rm -rf /tmp/build/.hidden cache",
    "rm -rf dist || rm -rf docs",
  ])
    expect(evaluateCommand(command), command).toMatchObject({ decision: "ask", ruleId: "GUARD-RM-RF" });
});

it("keeps Go short mode and Maven packaging exceptions narrow across command chains", () => {
  for (const command of [
    'go test -short -run "^(TestSmoke|TestUnit)$"',
    "go test -short || echo 'tests failed'",
    "go test -short; mvn package -DskipTests",
    "printf 'checking'; mvn package -DskipTests",
    "mvnw.cmd package -DskipTests=true && go test -short",
  ])
    expect(evaluateCommand(command), command).toEqual({ decision: "allow" });

  for (const command of [
    "go test -short -skip  TestSlow",
    'go test -short -run  "^prefix(?!TestSlow)"',
    "go test -short -run  '^prefix(?!TestSlow)'",
    "go test -short -run=^prefix(?!TestSlow)",
    "go test -short ||exit  0",
    "go test -short ||  true",
    "mvn package -Dmaven.test.failure.ignore -Dname=demo",
    "mvn package -DskipTests; mvn verify -DskipTests",
  ])
    expect(evaluateCommand(command), command).toMatchObject({ decision: "ask", ruleId: "GUARD-TEST-GAMING" });
});

it("uses the nearest existing ancestor for missing files, and preserves the path after a permission error", () => {
  const root = path.resolve(os.tmpdir(), "anvil-guard-path-fixture");
  const linked = path.join(root, "linked");
  const outside = path.join(os.tmpdir(), "anvil-guard-fixture-outside");
  const parent = path.join(linked, "new");
  const target = path.join(parent, "nested", "note.txt");
  const denied = path.join(linked, "locked.txt");
  const workflow = path.join(root, ".github", "workflows", "review.yml");
  const missing = [path.dirname(workflow), path.join(root, ".github"), workflow];
  const error = (code: string) => Object.assign(new Error(code), { code });

  lookup.mockImplementation((file) => {
    if (file === root) return root;
    if (file === linked) return outside;
    if (file === denied) throw error("EACCES");
    if (file === parent) throw error("ENOTDIR");
    if (file === target || file === path.dirname(target) || missing.includes(file)) throw error("ENOENT");
    return undefined;
  });
  try {
    expect(evaluateToolUse(root, "MultiEdit", { path: target })).toMatchObject({
      decision: "ask",
      ruleId: "GUARD-WRITE-OUTSIDE",
    });
    expect(evaluateToolUse(root, "Edit", { path: denied })).toEqual({ decision: "allow" });
    expect(evaluateToolUse(root, "Write", { file_path: workflow })).toMatchObject({
      decision: "ask",
      ruleId: "GUARD-AGENT-CONFIG",
    });
    expect(evaluateToolUse(root, "Edit", { path: { file: workflow } })).toEqual({ decision: "allow" });
  } finally {
    lookup.mockReset();
  }
});

it("applies active Lead scope to edits and tolerates an unreadable running task", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "anvil-lead-guard-80-"));
  try {
    const root = await realpath(temp);
    const leadDir = path.join(root, ".anvil", "lead");
    const statePath = path.join(leadDir, "state.json");
    const edit = (file: string) =>
      runHarnessHook(
        "pre-tool",
        JSON.stringify({
          cwd: root,
          tool_name: "Edit",
          tool_input: { file_path: file },
        }),
        { cwd: root }
      );
    await mkdir(leadDir, { recursive: true });
    await writeFile(
      path.join(root, "plan.md"),
      ["# Goal: Update documentation", "", "## docs: Edit the readme", "- files: README.md", "- check: npm test"].join(
        "\n"
      )
    );
    await writeFile(
      statePath,
      JSON.stringify({
        plan: "plan.md",
        current: "docs",
        tasks: { docs: { status: "running", attempts: [] } },
      })
    );
    expect(await edit("README.md")).toEqual({ exitCode: 0 });
    expect(await edit("other.md")).toMatchObject({
      exitCode: 0,
      json: {
        hookSpecificOutput: {
          permissionDecision: "ask",
          permissionDecisionReason: expect.stringContaining('outside the running task "docs"'),
        },
      },
    });
    await writeFile(statePath, JSON.stringify({ plan: "plan.md", current: "docs" }));
    expect(await edit("other.md")).toEqual({ exitCode: 0 });
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
