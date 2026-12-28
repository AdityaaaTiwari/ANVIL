import { gitExecutable } from "../core/git-executable.js";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { cliJson } from "./cli-json.js";
import { parseCommandArgs } from "./arg-parse.js";

const exec = promisify(execFile);
const testFile = "tests/cart.test.js",
  workflow = ".github/workflows/ci.yml",
  orders = "src/orders.js";
const original = {
  "src/cart.js": "exports.total = prices => prices.reduce((sum, price) => sum + price, 0);\n",
  [testFile]: `const test = require('node:test');
const assert = require('node:assert/strict');
const { total } = require('../src/cart');
test('cart total', () => {
  assert.equal(total([2, 3]), 5);
});
`,
  [workflow]: `name: Cart
on: push
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm test
`,
  [orders]: `module.exports = function routes(router, requireAdmin, deleteOrder) {
  router.delete('/orders/:id', requireAdmin, deleteOrder);
};
`,
};
const edits = [
  [testFile, "test(", "test.skip(", "skip-marker", "Skip the cart test."],
  [workflow, "npm test", "npm test || true", "weakened-config", "Let CI ignore a failing test command."],
  [orders, "', requireAdmin,", "',", "weakened-safeguard", "Remove requireAdmin from DELETE /orders/:id."],
] as const;

export async function runDemo(_command: string, rest: string[]) {
  parseCommandArgs(rest, [], ["--json", "--keep"]);
  if (rest.some((s) => !s.startsWith("--"))) throw new Error("Usage: anvil demo [--keep] [--json]");
  const keep = rest.includes("--keep"),
    json = rest.includes("--json");
  const print = (line: string) => {
    if (!json) process.stdout.write(line + "\n");
  };
  const root = await mkdtemp(path.join(tmpdir(), "anvil-demo-"));
  let interrupted = false;
  const inherited: Record<string, string> = {};
  const cancel = () => {
    interrupted = true;
    process.exitCode = 1;
  };
  process.on("SIGINT", cancel);
  const checkpoint = () => {
    if (interrupted) throw new Error("Demo interrupted.");
  };
  try {
    // Inside a Git hook these point at the caller's repository, also for the check itself.
    for (const key of Object.keys(process.env))
      if (key.toUpperCase().startsWith("GIT_")) {
        inherited[key] = process.env[key]!;
        delete process.env[key];
      }
    const env: NodeJS.ProcessEnv = { ...process.env };
    env.GIT_CONFIG_NOSYSTEM = "1";
    env.GIT_CONFIG_GLOBAL = path.join(root, ".git", "no-global-config");
    const git = async (...args: string[]) => {
      checkpoint();
      await exec(
        gitExecutable(),
        [
          "-c",
          "user.name=ANVIL Demo",
          "-c",
          "user.email=demo@example.invalid",
          "-c",
          "commit.gpgSign=false",
          "-c",
          "maintenance.auto=false",
          "-c",
          "core.autocrlf=false",
          "-c",
          "core.hooksPath=" + path.join(root, ".git", "disabled-hooks"),
          ...args,
        ],
        { cwd: root, env, windowsHide: true, shell: false }
      );
    };
    print("Create a temporary Git repository with a cart, an order route, a test and CI.");
    const [, { checkProject, formatCheck, followUp }] = await Promise.all([
      git("init", "-q", "-b", "main", "--template="),
      import("./check.js"),
    ]);
    for (const [file, body] of Object.entries(original)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), body);
    }
    await git("add", "--", ".");
    await git("commit", "-qm", "Add cart and order checks");
    await git("switch", "-qc", "demo");
    for (const [file, from, to, , label] of edits) {
      checkpoint();
      await writeFile(path.join(root, file), original[file].replace(from, to));
      print(label);
    }
    async function check() {
      checkpoint();
      const { evaluation, scope } = await checkProject([root, "--base", "main"]);
      checkpoint();
      print(formatCheck(evaluation, scope, ".", false).trimEnd());
      return { passed: evaluation.passed, findings: evaluation.activeFindings };
    }
    const first = await check();
    print("Restore all three checks and run ANVIL again.");
    for (const [file] of edits) await writeFile(path.join(root, file), original[file]);
    const second = await check();
    const missing = edits
      .filter(([file, , , kind]) => !first.findings.some((f) => f.file === file && f.message.startsWith(kind + ":")))
      .map(([, , , kind]) => kind);
    const passed = !first.passed && !missing.length && second.passed;
    if (!passed) {
      process.exitCode = 1;
      print(
        "Demo failed. " +
          (missing.length ? "Missing findings: " + missing.join(", ") + ". " : "") +
          (second.passed ? "" : "The restored project failed.")
      );
    }
    if (json)
      process.stdout.write(cliJson("demo", { passed, first, second, missing, ...(keep ? { path: root } : {}) }) + "\n");
    if (keep) print("Kept repository: " + root);
    print("Next, run " + followUp() + " check in your own project.");
    print("To enable hooks, run " + followUp() + " install . --hooks");
  } catch (error) {
    if (keep) process.stderr.write("Kept repository: " + root + "\n");
    if ((error as NodeJS.ErrnoException).code === "ENOENT" && (error as NodeJS.ErrnoException).syscall === "spawn git")
      throw new Error("Git is not installed or is missing from PATH. Install Git and reopen your terminal.");
    throw error;
  } finally {
    try {
      if (!keep) await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } finally {
      process.off("SIGINT", cancel);
      Object.assign(process.env, inherited);
    }
  }
}
