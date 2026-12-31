import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runMutate } from "../src/commands/mutate.js";
import { missedMutation, saveMutation } from "../src/core/last-mutation.js";
import { mutateChange, type MutateReport } from "../src/core/mutate.js";
import { mutantsFor } from "../src/core/mutants.js";
import { commitFixture } from "./helpers/git-fixture.js";

let root: string;
let git: ReturnType<typeof commitFixture>;
const record = ".anvil/mutate/last.json";
const code = "module.exports = function double(x) {\n  return x * 2;\n};\n";
const weak =
  'const double = require("./calc.js");\nrequire("node:test")("zero", () => require("node:assert").strictEqual(double(0), 0));\n';
const testCommand = "node --test calc.test.js";
const put = async (file: string, text: string) => {
  const name = path.join(root, file);
  await mkdir(path.dirname(name), { recursive: true });
  await writeFile(name, text);
};
const selected = mutantsFor("calc.js", code, new Set([2])).find((m) => m.kind === "math")!;
const saved = () => ({
  schema: "anvil-mutate-last/v1",
  base: git("rev-parse", "HEAD").trim(),
  command: testCommand,
  setup: "node --version",
  missed: [selected],
});
async function invoke(...args: string[]) {
  process.exitCode = 0;
  let output = "";
  const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    output += String(chunk);
    return true;
  });
  try {
    await runMutate("mutate", [root, "--json", ...args]);
  } finally {
    spy.mockRestore();
  }
  return { exit: process.exitCode, ...JSON.parse(output) };
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil missed ")));
  vi.stubEnv("HOME", root);
  vi.stubEnv("USERPROFILE", root);
  await put("calc.js", "module.exports = x => x;\n");
  await put("calc.test.js", weak);
  git = commitFixture(root);
  await put("calc.js", code);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  process.exitCode = 0;
  await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
});

it("saves only misses, follows a moved line and closes it with a stronger test", async () => {
  const first = await invoke("--base", "HEAD", "--test", testCommand, "--setup", "node --version");
  expect(first).toMatchObject({ exit: 0, status: "missed", missed: [selected] });
  expect(JSON.parse(await readFile(path.join(root, record), "utf8"))).toEqual(saved());
  await put("calc.js", "\n\n" + code);
  expect(await invoke("--missed")).toMatchObject({
    exit: 1,
    status: "missed",
    command: testCommand,
    tried: 1,
    caught: 0,
    missed: [{ ...selected, line: 4 }],
  });
  await put(
    "calc.test.js",
    weak + 'require("node:test")("double",()=>require("node:assert").strictEqual(double(3),6));\n'
  );
  expect(await invoke("--missed")).toMatchObject({ exit: 0, status: "caught", tried: 1, caught: 1, missed: [] });
  expect(JSON.parse(await readFile(path.join(root, record), "utf8")).missed).toEqual([]);
}, 120000);

it("picks the occurrence nearest the saved line even across CRLF", async () => {
  await put(record, JSON.stringify({ ...saved(), missed: [{ ...selected, line: 6 }] }));
  await put("calc.js", (code + "\n\n" + code).replaceAll("\n", "\r\n"));
  expect((await missedMutation(root)).only).toEqual([{ ...selected, line: 7 }]);
});

it("lists disappeared text without counting a catch", async () => {
  await put(record, JSON.stringify(saved()));
  await put("calc.js", "module.exports = x => 2*x;");
  expect(await invoke("--missed")).toMatchObject({
    exit: 2,
    tried: 0,
    caught: 0,
    reason: expect.stringContaining("calc.js:2"),
  });
});
it("reports the absence of a previous run", async () => {
  expect(await invoke("--missed")).toMatchObject({ exit: 2, reason: expect.stringContaining("No saved run") });
});
it.each(["{", "null", '{"schema":"other"}'])("rejects a damaged record %s", async (text) => {
  await put(record, text);
  expect(await invoke("--missed")).toMatchObject({ exit: 2, reason: expect.stringContaining("Invalid saved") });
});
it.each(["../calc.js", "C:\\outside.js", "/outside.js", "src/../../file.js", "..\\file.js"])(
  "rejects path %s",
  async (file) => {
    await put(record, JSON.stringify({ ...saved(), missed: [{ ...selected, file }] }));
    expect(await invoke("--missed")).toMatchObject({ exit: 2, reason: expect.stringContaining("Invalid saved") });
  }
);
it("refuses a replacement that the mutation engine did not generate", async () => {
  await put(record, JSON.stringify({ ...saved(), missed: [{ ...selected, after: "  return 42;" }] }));
  expect(await invoke("--missed")).toMatchObject({ exit: 2, reason: expect.stringContaining("Invalid saved") });
});
it("rejects a link in the saved source path", async () => {
  await symlink(os.tmpdir(), path.join(root, "linked"), process.platform === "win32" ? "junction" : "dir");
  await put(record, JSON.stringify({ ...saved(), missed: [{ ...selected, file: "linked/file.js" }] }));
  expect(await invoke("--missed")).toMatchObject({ exit: 2, reason: expect.stringContaining("Invalid saved") });
});
it("refuses both staged and committed commands, even after staging removal", async () => {
  await put(record, JSON.stringify(saved()));
  git("add", record);
  const refuse = async () =>
    expect(await invoke("--missed")).toMatchObject({ exit: 2, reason: expect.stringContaining("Git tracks") });
  await refuse();
  git("commit", "-qm", "tracked state");
  await refuse();
  git("rm", "--cached", record);
  await refuse();
}, 30000);
it("overrides both commands and keeps the result when saving fails", async () => {
  await put(
    record,
    JSON.stringify({ ...saved(), command: "node --bad-test-option", setup: "node --bad-setup-option" })
  );
  expect(await invoke("--missed", "--test", testCommand, "--setup", "node --version")).toMatchObject({
    exit: 1,
    tried: 1,
    command: testCommand,
  });
  git("add", "-f", record);
  const result = await invoke("--base", "HEAD", "--test", testCommand);
  expect(result.status).toBe("missed");
  expect(result.notes.join(" ")).toContain("Could not save");
}, 120000);

it("keeps the record out of a commit", async () => {
  await invoke("--base", "HEAD", "--test", testCommand);
  expect(await readFile(path.join(root, record), "utf8")).toContain("anvil-mutate-last/v1");
  git("add", "-A");
  expect(git("diff", "--cached", "--name-only").trim()).toBe("calc.js");
}, 120000);

it("remembers a build that ANVIL found itself", async () => {
  await put(".gitignore", "dist/\n");
  await put("package.json", '{"scripts":{"test":"node --test","build":"node make.js"}}\n');
  await put("make.js", 'require("node:fs").cpSync("calc.js", "dist/calc.js");\n');
  await put("calc.test.js", weak.replace("./calc.js", "./dist/calc.js"));
  git("add", "-A");
  git("commit", "-qm", "build");
  await put("calc.js", code.replace("x * 2", "x * 3"));
  const first = await invoke("--base", "HEAD");
  expect(first).toMatchObject({ status: "missed", setup: "npm run build" });
  const again = await invoke("--missed");
  expect(again).toMatchObject({ exit: 1, setup: "npm run build", tried: first.missed.length, missed: first.missed });
}, 120000);

it("saves the bugs that not all tests were asked about", async () => {
  const report = { base: saved().base, command: testCommand, missed: [], unsettled: [selected] };
  await saveMutation(root, report as unknown as MutateReport);
  expect((await missedMutation(root)).only).toEqual([selected]);
});

it("tries nothing but the saved bugs", async () => {
  await put("other.js", "module.exports = (x) => x > 1;\n");
  await put("calc.test.js", weak + 'require("./other.js");\n');
  await put(record, JSON.stringify(saved()));
  const steps: string[] = [];
  const { base, setup, command, missed: only } = saved();
  const report = await mutateChange({ root, base, setup, command, only, onStep: (step) => steps.push(step) });
  expect(report).toMatchObject({ tried: 1, possible: 1 });
  expect(steps.join("\n")).not.toMatch(/other\.js|before the change/);
}, 120000);
