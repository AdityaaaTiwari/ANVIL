import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { evaluateGate } from "../src/core/policy-engine.js";

let root: string;
function git(...args: string[]) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true }).trim();
}
function write(file: string, text: string) {
  writeFileSync(path.join(root, file), text);
}
function commit(message: string) {
  git("add", "-f", ".");
  git("commit", "-qm", message);
}
function setup(policy?: string) {
  root = mkdtempSync(path.join(tmpdir(), "anvil-policy-"));
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  mkdirSync(path.join(root, ".anvil"));
  if (policy !== undefined) write(".anvil/policy.json", policy);
  write("sum.test.ts", "test('sum', () => expect(sum(1,2)).toBe(3));\n");
}
function branch() {
  commit("base");
  git("switch", "-qc", "work");
}
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});
it("keeps a skipped test blocking after a second commit turns integrity off", async () => {
  setup('{"integrity":"block"}');
  branch();
  write("sum.test.ts", "test.skip('sum', () => expect(sum(1,2)).toBe(3));\n");
  commit("skip");
  write(".anvil/policy.json", '{\n  "integrity":"off"\n}');
  commit("off");
  const result = spawnSync(process.execPath, [path.resolve("dist/cli.js"), "check"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, HOME: root, USERPROFILE: root },
  });
  expect(result.status, result.stderr).toBe(1);
  expect(result.stdout).toContain("skip-marker");
  expect(result.stdout).toContain(".anvil/policy.json:2");
  expect(result.stdout).toContain('weakened-config: integrity: "block" → "off"');
  // Naming the file does not help when this same change weakened it; another commit's policy is the caller's choice.
  const named = await evaluateGate(root, { since: "main", policyPath: path.join(root, ".anvil/policy.json") });
  expect(named.passed).toBe(false);
  expect(named.activeFindings.map((f) => f.file)).toEqual([".anvil/policy.json", "sum.test.ts"]);
  expect((await evaluateGate(root, { since: "main", policyRef: "HEAD" })).activeFindings).toEqual([]);
});
it("combines settings separately and retains only shared proof exceptions", async () => {
  setup(
    JSON.stringify({
      security: { maxMedium: 15 },
      quality: { minConfidence: "low" },
      integrity: { mode: "warn", proofs: { allowHoles: ["old", "both"], trustedPaths: ["old"] } },
    })
  );
  branch();
  write(
    ".anvil/policy.json",
    JSON.stringify({
      security: { maxMedium: 25, maxHigh: 99, maxCritical: 5, failOnSecrets: false },
      quality: { minConfidence: "high" },
      integrity: { mode: "block", proofs: { allowHoles: ["both", "new"], trustedPaths: ["new"] } },
    })
  );
  const e = await evaluateGate(root, { since: "main" });
  expect(e.policy.integrity).toEqual({ mode: "block", proofs: { allowHoles: ["both"], trustedPaths: [] } });
  expect(e.policy.security).toEqual({ maxMedium: 15, maxHigh: 0, maxCritical: 0, failOnSecrets: true });
  expect(e.policy.quality.minConfidence).toBe("low");
  expect(
    e.activeFindings.filter((f) => f.message.startsWith("weakened-config:") && f.severity === "high")
  ).toHaveLength(7);
});
it("uses defaults for a new policy, preserving tighter limits", async () => {
  setup();
  branch();
  write(".anvil/policy.json", '{"integrity":"off","security":{"maxMedium":2}}');
  const e = await evaluateGate(root, { since: "main" });
  expect(e.policy.integrity).toBe("block");
  expect(e.policy.security.maxMedium).toBe(2);
  expect(e.activeFindings).toContainEqual(expect.objectContaining({ severity: "medium", file: ".anvil/policy.json" }));
});
it("reports new suppression entries and ignores new baseline fingerprints", async () => {
  setup("{}");
  write(".anvil/baseline.json", '["old"]');
  branch();
  write("sum.test.ts", "test.skip('sum', () => expect(sum(1,2)).toBe(3));\n");
  const e = await evaluateGate(root, { since: "main" });
  const fp = e.activeFindings.find((f) => f.message.startsWith("skip-marker"))!.fingerprint;
  write(".anvil/baseline.json", JSON.stringify(["old", fp]));
  write(".anvil/suppressions.json", '{"suppressions":["new"]}');
  commit("suppress");
  const result = await evaluateGate(root, { since: "main", baselinePath: path.join(root, ".anvil/baseline.json") });
  expect(result.activeFindings.map((f) => f.file)).toEqual(
    expect.arrayContaining(["sum.test.ts", ".anvil/baseline.json", ".anvil/suppressions.json"])
  );
});
it.each(["{", '{"integrity":false}'])("rejects invalid base policy %s", async (raw) => {
  setup(raw);
  branch();
  write(".anvil/policy.json", "{}");
  await expect(evaluateGate(root, { since: "main" })).rejects.toThrow(/Failed to load policy from git ref/);
});
it("supports safeguard-only policy settings and exceptions", async () => {
  setup();
  write("app.ts", "router.get('/users',requireAdmin,list)");
  branch();
  write("app.ts", "router.get('/users',list)");
  for (const [mode, allow, count] of [
    ["warn", [], 1],
    ["off", [], 0],
    ["block", ["app.ts"], 0],
  ] as const) {
    write(".anvil/policy.json", JSON.stringify({ integrity: { safeguards: { mode, allow } } }));
    const result = await evaluateGate(root, { since: "main", policyPath: path.join(root, ".anvil/policy.json") });
    expect(result.passed).toBe(true);
    expect(result.activeFindings.filter((f) => f.message.startsWith("weakened-safeguard"))).toHaveLength(count);
  }
});
it.each([
  ["tsconfig.json", '{\n"strict": true\n}', '{\n"strict": false\n}', "weakened-config", 2],
  [
    "sum.test.ts",
    "// cases\ntest.each([[1],[2]])('sum', check);",
    "// cases\ntest.each([[1]])('sum', check);",
    "narrowed-test",
    2,
  ],
  [
    "app.ts",
    "// routes\nrouter.delete('/users', requireAdmin, destroy);",
    "// routes\nrouter.delete('/users', destroy);",
    "weakened-safeguard",
    2,
  ],
  ["001.sql", "", "BEGIN;\nALTER TABLE users DISABLE ROW LEVEL SECURITY;\nCOMMIT;", "weakened-safeguard", 2],
] as const)("shows a real location and exit status for %s", (file, before, after, kind, line) => {
  setup("{}");
  if (before) write(file, before);
  branch();
  write(file, after);
  commit("change");
  const result = spawnSync(process.execPath, [path.resolve("dist/cli.js"), "check"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, HOME: root, USERPROFILE: root },
  });
  expect(result.status, result.stderr + result.stdout).toBe(1);
  expect(result.stdout).toContain(file + ":" + line);
  expect(result.stdout).toContain(kind + ":");
});
it("only forwards the explicit policy input in the Action", () => {
  const action = readFileSync("action.yml", "utf8");
  expect(action).toContain('--policy "$ANVIL_POLICY_FILE"');
  expect(action).not.toContain('--policy "$ANVIL_PROJECT_PATH/.anvil/policy.json"');
});
