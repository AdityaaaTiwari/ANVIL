import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  commandsFromMakefile,
  commandsFromMarkdown,
  commandsFromWorkflow,
  replayGuard,
} from "../src/core/guard-replay.js";
import { safeRm } from "./test-helpers.js";

describe("guard replay", () => {
  it("extracts commands from shell blocks, keeping only prompted lines when output is shown", () => {
    const md = [
      "```bash",
      "npm ci",
      "# a comment",
      "npm test -- \\",
      "  --run",
      "```",
      "```console",
      "$ pytest -q",
      "1 passed",
      "```",
      "```js",
      "rm -rf /",
      "```",
    ].join("\n");
    expect(commandsFromMarkdown(md)).toEqual(["npm ci", "npm test -- --run", "pytest -q"]);
  });

  it("extracts run steps from workflows, block and quoted scripts alike", () => {
    const yml = [
      "jobs:",
      "  t:",
      "    steps:",
      "      - run: npm ci",
      "      - name: test",
      "        run: |",
      "          npm test",
      "          npm run lint",
      "      - uses: actions/checkout@v4",
      '      - run: "set -e\\ngo test ./..."',
    ].join("\n");
    expect(commandsFromWorkflow(yml)).toEqual(["npm ci", "npm test", "npm run lint", "set -e", "go test ./..."]);
    expect(commandsFromMakefile("build:\n\t@go build ./...\nclean:\n\t-rm -f out\n")).toEqual([
      "go build ./...",
      "rm -f out",
    ]);
  });

  it("replays a repository through Guard and skips test fixtures", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "anvil-guard-replay-"));
    try {
      await mkdir(path.join(root, ".github", "workflows"), { recursive: true });
      await mkdir(path.join(root, "tests", "fixtures"), { recursive: true });
      await writeFile(path.join(root, ".github", "workflows", "ci.yml"), "steps:\n  - run: sudo apt-get update\n");
      await writeFile(path.join(root, "README.md"), "```sh\nnpm test\nnpm test\ngit push --force origin main\n```\n");
      await writeFile(path.join(root, "tests", "fixtures", "Makefile"), "x:\n\trm -rf /\n");
      const report = await replayGuard([root]);
      expect(report.commands).toBe(3);
      expect(report.flagged.map((c) => [c.ruleId, c.decision])).toEqual([
        ["GUARD-SUDO", "ask"],
        ["GUARD-FORCE-PUSH", "ask"],
      ]);
      expect(report.denied).toBe(0);
    } finally {
      await safeRm(root);
    }
  });
});
