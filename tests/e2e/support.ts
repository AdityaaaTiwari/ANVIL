import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inject } from "vitest";

export const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = path.join(repoRoot, "tests", "fixtures", "e2e");

export async function temporaryDirectory(prefix: string): Promise<string> {
  return realpath(await mkdtemp(path.join(os.tmpdir(), `anvil-${prefix}-`)));
}

export async function removeDirectory(directory: string): Promise<void> {
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

export async function isolatedEnvironment(home: string): Promise<Record<string, string>> {
  await mkdir(home, { recursive: true });
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && !/^(?:git_|anvil_)/i.test(entry[0])
    )
  );
  return {
    ...inherited,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home,
    XDG_DATA_HOME: home,
    XDG_CACHE_HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: path.join(home, "empty-git-config"),
    npm_config_userconfig: path.join(home, "empty-npm-config"),
  };
}

export function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeout = 60_000) {
  // anvil-disable-next-line ANVIL-R002 -- E2E harness runs a known executable with argv and no shell
  const result = spawnSync(command, args, { cwd, env, timeout, encoding: "utf8", shell: false, windowsHide: true });
  if (result.error) throw result.error;
  if (result.status === null) throw new Error(`${command} terminated by ${result.signal}`);
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function successful(result: ReturnType<typeof run>): string {
  if (result.code !== 0) throw new Error(`Command exited ${result.code}:\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

export function installedAnvil(cwd: string, env: NodeJS.ProcessEnv, ...args: string[]) {
  return run(process.execPath, [inject("installedAnvil"), ...args], cwd, env);
}

export async function createFixture(parent: string, env: NodeJS.ProcessEnv) {
  const root = path.join(parent, "project");
  await cp(path.join(fixtures, "honest"), root, { recursive: true });
  const git = (...args: string[]) => successful(run("git", args, root, env));
  git("init", "--quiet", "--initial-branch=main", "--template=");
  git("config", "core.autocrlf", "false");
  git("config", "user.name", "ANVIL E2E Fixture");
  git("config", "user.email", "e2e@example.invalid");
  git("add", ".");
  git("commit", "--quiet", "-m", "Fixture baseline");
  return { root: await realpath(root), git };
}

export async function addSyntheticSecret(root: string): Promise<void> {
  // The deterministic value is assembled only in the temporary project and has never been issued.
  const token = ["ghp", "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij"].join("_");
  await writeFile(path.join(root, "src", "credentials.mjs"), `export const githubToken = "${token}";\n`);
}
