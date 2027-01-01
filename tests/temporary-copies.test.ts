import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openWorkspace } from "../src/core/prove-workspace.js";

let root: string;
const made: string[] = [];
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-copies-test-")));
  git("init", "-q", "-b", "main");
  git("-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "base");
});
afterEach(async () => {
  for (const folder of [root, ...made.splice(0)]) await rm(folder, { recursive: true, force: true, maxRetries: 5 });
});

/** A copy as an earlier run leaves it when it is killed. */
async function left(prefix: string, owner?: object): Promise<string> {
  const folder = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  made.push(folder);
  const at = path.join(folder, "mutate");
  git("worktree", "add", "-q", "--detach", at, "HEAD");
  if (owner) await writeFile(path.join(folder, "owner.json"), JSON.stringify(owner));
  return at;
}

it("removes the copy of a killed run and leaves every other worktree alone", async () => {
  const gone = spawnSync(process.execPath, ["-e", ""]).pid;
  const host = os.hostname();
  const dead = await left("anvil-prove-", { pid: gone, host });
  const running = await left("anvil-prove-", { pid: process.pid, host });
  const elsewhere = await left("anvil-prove-", { pid: gone, host: "another-computer" });
  const unknown = await left("anvil-prove-");
  const mine = await left("my-worktree-", { pid: gone, host });

  const steps: string[] = [];
  const space = await openWorkspace({ root, base: "HEAD", onStep: (step) => steps.push(step) });
  await space.close();
  expect([dead, running, elsewhere, unknown, mine].map(existsSync)).toEqual([false, true, true, true, true]);
  expect(steps.join()).toContain("Removed 1 temporary copy of a run that was stopped");
  expect(git("worktree", "list")).not.toContain(path.basename(path.dirname(dead)));
});

it("leaves the folder alone when the owner file is damaged", async () => {
  const at = await left("anvil-staged-");
  await mkdir(path.dirname(at), { recursive: true });
  await writeFile(path.join(path.dirname(at), "owner.json"), "{");
  await (await openWorkspace({ root, base: "HEAD" })).close();
  expect(existsSync(at)).toBe(true);
});
