import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/** Runs the shell steps of action.yml as they are. A fake `anvil` writes down how it was called and ends as told. */
const ACTION = readFileSync("action.yml", "utf8").replace(/\r\n/g, "\n");
function script(name: string): string {
  const step = ACTION.slice(ACTION.indexOf(`- name: ${name}`));
  const lines = step.slice(step.indexOf("run: |\n") + 7).split("\n");
  const end = lines.findIndex((line) => line.trim() && !line.startsWith("        "));
  return lines
    .slice(0, end < 0 ? undefined : end)
    .map((line) => line.slice(8))
    .join("\n");
}

describe.skipIf(process.platform === "win32")("the steps of the Action", () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(path.join(os.tmpdir(), "anvil-action-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function run(name: string, env: Record<string, string>, code = 0, said = "ANVIL mutate · x") {
    const bin = path.join(dir, "anvil");
    const calls = path.join(dir, "calls");
    writeFileSync(calls, "");
    writeFileSync(path.join(dir, "env"), "");
    writeFileSync(bin, `#!/bin/sh\necho "$*" >> "${calls}"\necho "${said}"\nexit ${code}\n`);
    chmodSync(bin, 0o755);
    const clean = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !/^(?:GITHUB|ANVIL|GIT)_/.test(key))
    );
    const result = spawnSync("bash", ["-c", script(name)], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...clean,
        ANVIL_BIN: bin,
        RUNNER_TEMP: dir,
        GITHUB_ENV: path.join(dir, "env"),
        ANVIL_PROJECT_PATH: dir,
        ...env,
      },
    });
    return { code: result.status, out: result.stdout + result.stderr, calls: readFileSync(calls, "utf8").trim() };
  }

  const mutate = (env: Record<string, string>, code: number, said?: string) =>
    run(
      "Check that the tests notice bugs in the change",
      { ANVIL_MUTATE_TEST: "npm test", ANVIL_MUTATE_SETUP: "", ANVIL_MUTATE_MIN: "", ...env },
      code,
      said
    );

  it("fails a required minimum without an answer", () => {
    const pull = { GITHUB_BASE_REF: "main", ANVIL_BASE: "abc" };
    const required = { ...pull, ANVIL_MUTATE_MIN: "80" };
    expect(mutate(required, 0)).toMatchObject({ code: 0, calls: expect.stringContaining("--min 80 --base abc") });
    expect(mutate(required, 1).code).toBe(1);
    expect(mutate(required, 2)).toMatchObject({ code: 1, out: expect.stringContaining("::error") });
    expect(mutate(required, 137).code).toBe(1);
    const missing = mutate({ ...required, ANVIL_BASE: "" }, 0);
    expect(missing).toMatchObject({ code: 1, calls: "", out: expect.stringContaining("fetch-depth: 0") });
  });

  it("only informs without a minimum", () => {
    const pull = { GITHUB_BASE_REF: "main", ANVIL_BASE: "abc" };
    expect(mutate(pull, 2)).toMatchObject({ code: 0, out: expect.stringContaining("::notice") });
    expect(mutate({ ...pull, ANVIL_BASE: "" }, 0)).toMatchObject({
      code: 0,
      out: expect.stringContaining("::warning"),
    });
  });

  it("fails a required prove without an answer", () => {
    const prove = (required: string, code: number, base = "abc") =>
      run(
        "Run the earlier tests on the new code",
        {
          ANVIL_PROVE_TEST: "npm test",
          ANVIL_PROVE_SETUP: "",
          ANVIL_PROVE_BASE: "",
          ANVIL_PROVE_REQUIRED: required,
          GITHUB_BASE_REF: "main",
          ANVIL_BASE: base,
        },
        code
      ).code;
    expect([prove("true", 0), prove("true", 1), prove("true", 2), prove("true", 0, "")]).toEqual([0, 1, 1, 1]);
    expect([prove("false", 1), prove("false", 2), prove("false", 0, "")]).toEqual([0, 0, 0]);
  });

  const gate = (env: Record<string, string>, code = 0) =>
    run(
      "Run ANVIL",
      {
        ANVIL_OPERATION: "gate",
        ANVIL_SARIF_FILE: "",
        ANVIL_POLICY_FILE: "",
        ANVIL_BASELINE_FILE: "",
        ANVIL_FAIL_ON_WARNINGS: "false",
        ANVIL_SINCE: "",
        ANVIL_MIN_CONFIDENCE: "",
        ANVIL_IMPORT_SARIF: "",
        ANVIL_TEST_CHANGES: "true",
        ANVIL_REQUIRE_BASE: "false",
        ...env,
      },
      code
    );

  it("checks test changes on a pull request without any setting", () => {
    expect(gate({ GITHUB_BASE_REF: "main", ANVIL_BASE: "abc" }).calls).toContain("--tests-since abc");
    expect(gate({ GITHUB_BASE_REF: "main", ANVIL_BASE: "abc", ANVIL_SINCE: "v1" }).calls).not.toContain("tests-since");
    expect(gate({ GITHUB_BASE_REF: "main", ANVIL_BASE: "abc", ANVIL_TEST_CHANGES: "false" }).calls).not.toContain(
      "since"
    );
    expect(gate({}).calls).not.toContain("since");
    expect(gate({ GITHUB_BASE_REF: "main", ANVIL_BASE: "abc" }, 1).code).toBe(1);
    const missing = { GITHUB_BASE_REF: "main", ANVIL_BASE: "" };
    expect(gate(missing)).toMatchObject({ code: 0, out: expect.stringContaining("TEST CHANGES NOT CHECKED") });
    expect(gate({ ...missing, ANVIL_REQUIRE_BASE: "true" })).toMatchObject({ code: 1, calls: "" });
  });

  it("gets the history that a shallow checkout lacks", () => {
    const origin = path.join(dir, "origin");
    mkdirSync(origin);
    const git = (at: string, ...args: string[]) =>
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], {
        cwd: at,
        encoding: "utf8",
      });
    git(origin, "init", "-q", "-b", "main");
    for (const name of ["a", "b"]) git(origin, "commit", "-q", "--allow-empty", "-m", name);
    const fork = git(origin, "rev-parse", "HEAD").trim();
    git(origin, "switch", "-qc", "work");
    for (const name of ["c", "d"]) git(origin, "commit", "-q", "--allow-empty", "-m", name);
    git(origin, "switch", "-q", "main");
    git(origin, "commit", "-q", "--allow-empty", "-m", "e");
    const clone = path.join(dir, "clone");
    git(dir, "clone", "-q", "--depth", "1", "--branch", "work", pathToFileURL(origin).href, clone);
    const find = (base: string) =>
      run("Find the commit to compare with", {
        ANVIL_PROJECT_PATH: clone,
        GITHUB_BASE_REF: base,
        GITHUB_REF: "refs/heads/work",
      });
    expect(find("main")).toMatchObject({ code: 0, out: expect.stringContaining(`Comparing with ${fork}`) });
    expect(readFileSync(path.join(dir, "env"), "utf8")).toContain(`ANVIL_BASE=${fork}`);
    // A complete clone that only does not know the branch yet.
    git(clone, "update-ref", "-d", "refs/remotes/origin/main");
    expect(find("main").out).toContain(`Comparing with ${fork}`);
    expect(find("gone").code).toBe(0);
    expect(readFileSync(path.join(dir, "env"), "utf8")).toBe("ANVIL_BASE=\n");
  });
});
