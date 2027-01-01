import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { anchors, runExplain } from "../src/commands/explain.js";
import { runCheck } from "../src/commands/check.js";
import { currentFile } from "../src/core/check-file.js";
import { explainRule } from "../src/core/explanations.js";
import { lastCheckPath } from "../src/core/last-gate.js";

let root: string;
const exit = process.exitCode;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "explain check "));
  vi.stubEnv("npm_command", undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = exit;
  await rm(root, { recursive: true, force: true, maxRetries: 4 });
});
async function invoke(cmd: string, ...args: string[]) {
  let out = "",
    err = "";
  process.exitCode = 0;
  const stdout = vi.spyOn(process.stdout, "write").mockImplementation((x) => {
    out += String(x);
    return true;
  });
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation((x) => {
    err += String(x);
    return true;
  });
  try {
    await (cmd === "check" ? runCheck : runExplain)(cmd, [...args, root]);
    return { out, err, code: Number(process.exitCode) };
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
}
it("has explanations for every declared integrity kind and scanner rule", async () => {
  const source = (file: string) => readFile(path.resolve("src/core", file + ".ts"), "utf8");
  const types = await source("integrity/types");
  const ids = new Set(Array.from(types.matchAll(/\|\s*"([^"]+)"/g), (m) => m[1]!).filter((k) => k !== "high"));
  for (const file of [
    "security-scanner",
    "code-review",
    "review-rules",
    "agent-security-audit",
    "supply-chain-scanner",
    "binary-intelligence",
  ]) {
    const text = await source(file);
    for (const m of text.matchAll(/\b(?:rule|id|ruleId):\s*"([^"]+)"/g)) ids.add(m[1]!);
  }
  expect(ids.size).toBeGreaterThan(60);
  for (const id of ids)
    expect(explainRule(id), id).toEqual([expect.any(String), expect.any(String), expect.any(String)]);
  expect(explainRule("toString")).toBeUndefined();
});
it("uses the printed order, reads actual Git lines and rejects stale files", async () => {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "-qb", "main");
  const file = path.join(root, "cart.test.js"),
    ci = path.join(root, ".gitlab-ci.yml"),
    view = path.join(root, "view.js");
  const pad = "// pad\n".repeat(22);
  await writeFile(file, pad + "test('cart total', run)\n");
  await writeFile(ci, "verify:\n  script:\n    - npm test\n");
  await writeFile(view, "output.textContent = input;\n");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "base");
  await writeFile(file, pad + "test.skip('cart total', run)\n");
  await writeFile(ci, "verify:\n  script:\n    - npm test || true\n");
  await writeFile(view, "output.innerHTML = input;\n");
  const check = await invoke("check", "--base", "HEAD");
  expect(check.out.trim().split("\n").at(-1)).toBe("Details: anvil explain 1 " + JSON.stringify(root));
  const raw = await readFile(lastCheckPath(root), "utf8");
  expect(raw).not.toMatch(/cart total|npm test|output\.innerHTML/);
  for (const [i, f] of ["cart.test.js", ".gitlab-ci.yml", "view.js"].entries()) {
    const result = await invoke("explain", String(i + 1), "--json");
    expect(result.code, result.err).toBe(0);
    const data = JSON.parse(result.out);
    expect(data.file).toBe(f);
    expect(data.feedback).toContain("feedback " + (i + 1));
    expect(data.before.length).toBeLessThanOrEqual(12);
    expect(data.after.length).toBeLessThanOrEqual(12);
    if (i === 0) {
      expect(data.before.at(-1)).toEqual({ line: 23, text: "test('cart total', run)" });
      expect(data.after.at(-1)).toEqual({ line: 23, text: "test.skip('cart total', run)" });
    }
    if (i === 1) expect(data.why).toContain("even when a test fails");
  }
  expect((await invoke("explain", "4")).code).toBe(2);
  const human = (await invoke("explain", "3")).out;
  expect(human).toMatch(
    /What was found[\s\S]+Before[\s\S]+After[\s\S]+Why it matters[\s\S]+How to fix it[\s\S]+feedback 3/
  );
  const data = JSON.parse(raw);
  await writeFile(lastCheckPath(root), JSON.stringify({ ...data, checkBase: "f".repeat(40) }));
  expect((await invoke("explain", "1")).err).toContain("Git base");
  await writeFile(lastCheckPath(root), raw);
  await writeFile(file, "changed()\n");
  const stale = await invoke("explain", "1");
  expect(stale.code).toBe(2);
  expect(stale.err).toContain("run anvil check");
  expect(stale.out).toBe("");
}, 60000);
it("redacts credentials even in neighboring lines and uses the npx form", async () => {
  const credential = "ghp_" + "x".repeat(36);
  vi.stubEnv("npm_command", "exec");
  await writeFile(path.join(root, "app.js"), "const key = '" + credential + "'\noutput.innerHTML = data\n");
  const check = await invoke("check", "--all");
  expect(check.out).toContain("Details: npx -y anvil-engineering-workbench explain 1");
  for (const n of ["1", "2"]) {
    const result = await invoke("explain", "--json", n);
    expect(result.code, result.err).toBe(0);
    expect(result.out).not.toContain(credential);
    expect(JSON.parse(result.out)).toMatchObject({
      base: null,
      before: [],
      feedback: expect.stringContaining("npx -y anvil-engineering-workbench feedback " + n),
    });
    expect(result.out).toContain("[redacted]");
  }
  expect(await readFile(lastCheckPath(root), "utf8")).not.toContain(credential);
});
it.each([
  ['app.delete("/orders/:id", verifyToken, handler);', false],
  ['import { verifyToken } from "./auth";', false],
  ["if (!checkPassword(user, password)) return deny();", false],
  ["const token = readToken(request);", false],
  ['const password = "hunter2";', true],
  ["DB_PASSWORD: hunter2", true],
  ["API_KEY=abc123", true],
  ['headers["Authorization"] = "Basic abcdefgh";', true],
  ["curl -H 'Authorization: Bearer abc'", true],
  ["url = connect(`postgres://admin:pw@db/shop`);", true],
])("shows a name and hides a value: %s", async (line, hidden) => {
  await writeFile(path.join(root, "app.js"), line + "\noutput.innerHTML = data\n");
  await invoke("check", "--all");
  const { out } = await invoke("explain", "1", "--json");
  expect(JSON.parse(out).after[0].text).toBe(hidden ? "[redacted]" : line);
});
it("rejects missing records, invalid indices and unsafe paths", async () => {
  for (const arg of ["0", "1", "1.5", "a"]) {
    const result = await invoke("explain", arg, "--json");
    expect(result.code).toBe(2);
    expect(JSON.parse(result.out).error).toContain("anvil check");
  }
  for (const file of ["../package.json", "a/../../b", ".git/config", "a:stream", "/tmp/file"])
    await expect(currentFile(root, file)).rejects.toThrow();
  expect((await currentFile(root, "gone")).digest).toBe("missing");
});
it("tracks added, shifted, replaced and deleted lines", () => {
  const diff = "@@ -1,0 +2,4 @@\n@@ -8,3 +12,2 @@\n@@ -17,2 +19,0 @@";
  expect(anchors(diff, 0)).toEqual([1, 2]);
  expect(anchors(diff, 4)).toEqual([1, 4]);
  expect(anchors(diff, 8)).toEqual([4, 8]);
  expect(anchors(diff, 13)).toEqual([9, 13]);
  expect(anchors(diff, 17)).toEqual([17, 19]);
  expect(anchors("", 8)).toEqual([8, 8]);
});
