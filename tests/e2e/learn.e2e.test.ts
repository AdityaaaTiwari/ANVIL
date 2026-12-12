import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, it } from "vitest";
import {
  createFixture,
  installedAnvil,
  isolatedEnvironment,
  removeDirectory,
  successful,
  temporaryDirectory,
} from "./support.js";

it("learns a verified skill from a fixed test using the packed CLI", async () => {
  const scratch = await temporaryDirectory("e2e-learn");
  try {
    const home = path.join(scratch, "home");
    await mkdir(home);
    const env = await isolatedEnvironment(await realpath(home));
    const { root, git } = await createFixture(scratch, env);
    const source = path.join(root, "src", "math.mjs");
    const original = await readFile(source, "utf8");
    const cli = (...args: string[]) => installedAnvil(root, env, ...args);
    const learn = () =>
      cli(
        "learn",
        "--title",
        "Addition subtracts",
        "--problem",
        "The add function subtracts the second operand.",
        "--fix",
        "Return the sum of both operands.",
        "--verify",
        "node --test",
        "--evidence",
        "tests/math.test.mjs",
        "--json"
      );
    await writeFile(source, original.replace("a + b", "a - b"));
    const failed = learn();
    expect(failed.code).toBe(1);
    expect(JSON.parse(failed.stdout)).toMatchObject({ saved: false });
    const skillFile = path.join(root, ".claude", "skills", "addition-subtracts", "SKILL.md");
    await expect(readFile(skillFile, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await writeFile(source, original);
    const saved = JSON.parse(successful(learn()));
    expect(saved.skill).toMatchObject({ verified: true, commit: git("rev-parse", "--short", "HEAD").trim() });
    expect(await readFile(skillFile, "utf8")).toContain('verify: "node --test"');
    const listed = JSON.parse(successful(cli("skills", "--json")));
    expect(listed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "addition-subtracts", source: "workspace", filePath: skillFile }),
      ])
    );
  } finally {
    await removeDirectory(scratch);
  }
});
