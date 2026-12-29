import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { commitFixture } from "./helpers/git-fixture.js";

it("preserves the Git diagnostics for an empty fixture", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "empty fixture "));
  try {
    expect(() => commitFixture(root)).toThrow(
      /git commit -q -m base failed[\s\S]+exit 1[\s\S]+stdout\n[\s\S]+stderr\n/
    );
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
it("commits the fixture even with inherited ignore rules and an unrelated index", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "fixture config "));
  const repo = await mkdtemp(path.join(tmpdir(), "polyglot fixture "));
  try {
    const config = path.join(home, "config");
    await writeFile(path.join(home, "ignore"), "MathTest.java\n");
    await writeFile(config, '[core]\n excludesFile = "' + home.split(path.sep).join("/") + '/ignore"\n');
    vi.stubEnv("GIT_CONFIG_GLOBAL", config);
    vi.stubEnv("GIT_INDEX_FILE", path.join(home, "absent", "index"));
    await writeFile(path.join(repo, "MathTest.java"), "class MathTest {}\n");
    const git = commitFixture(repo);
    expect(git("ls-files").trim()).toBe("MathTest.java");
    expect(git("show", "HEAD:MathTest.java")).toBe("class MathTest {}\n");
    expect(() => git("rev-parse", "--verify", "absent")).toThrow(/stderr\n.+/);
  } finally {
    vi.unstubAllEnvs();
    await Promise.all([home, repo].map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5 })));
  }
});
