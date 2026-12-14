import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { auditHistory, detectAgent, formatHistoryAudit, historyAuditMarkdown } from "../src/core/history-audit.js";

const meta = (fields: Partial<Parameters<typeof detectAgent>[0]>) => ({
  author: "Jane Dev",
  email: "jane@example.com",
  committer: "Jane Dev",
  committerEmail: "jane@example.com",
  body: "fix: something\n",
  ...fields,
});

describe("detectAgent", () => {
  it.each([
    ["Claude Code trailer", { body: "fix: x\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n" }, "Claude Code"],
    [
      "Claude Code model trailer",
      { body: "feat\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" },
      "Claude Code",
    ],
    [
      "Claude Code footer",
      { body: "feat\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)" },
      "Claude Code",
    ],
    [
      "claude[bot] author",
      { author: "claude[bot]", email: "209825114+claude[bot]@users.noreply.github.com" },
      "Claude Code",
    ],
    ["Codex connector", { author: "chatgpt-codex-connector[bot]", email: "x@users.noreply.github.com" }, "Codex"],
    ["Codex trailer", { body: "fix\n\nCo-authored-by: Codex <codex@openai.com>" }, "Codex"],
    [
      "Copilot agent author",
      { author: "copilot-swe-agent[bot]", email: "198982749+Copilot@users.noreply.github.com" },
      "GitHub Copilot",
    ],
    [
      "Copilot trailer",
      { body: "x\n\nCo-authored-by: Copilot <175728472+Copilot@users.noreply.github.com>" },
      "GitHub Copilot",
    ],
    ["Cursor trailer", { body: "x\n\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>" }, "Cursor"],
    ["Jules bot", { author: "google-labs-jules[bot]", email: "x@users.noreply.github.com" }, "Gemini / Jules"],
    ["Devin bot", { author: "devin-ai-integration[bot]", email: "x@users.noreply.github.com" }, "Devin"],
    ["Aider author", { author: "Jane Dev (aider)" }, "Aider"],
    [
      "Amp trailer",
      { body: "x\n\nAmp-Thread: https://ampcode.com/threads/T-1\nCo-authored-by: Amp <amp@ampcode.com>" },
      "Amp",
    ],
  ])("recognizes %s", (_name, fields, agent) => {
    expect(detectAgent(meta(fields))).toBe(agent);
  });

  it.each([
    ["a plain commit", {}],
    ["Claude named in the subject", { body: "docs: explain how to use Claude with the API\n" }],
    ["Copilot named in the body", { body: "fix: copilot completions in the editor\n\nCopilot users saw x" }],
    ["a human co-author", { body: "fix\n\nCo-authored-by: Claude Monet <monet@example.com>" }],
  ])("does not attribute %s", (_name, fields) => {
    expect(detectAgent(meta(fields))).toBeUndefined();
  });
});

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
  );
});

async function repoWithHistory() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-history-audit-")));
  dirs.push(root);
  const git = (...args: string[]) =>
    // anvil-disable-next-line ANVIL-R002 -- fixed "git" binary with literal argument arrays in a temp test repo
    execFileSync(
      "git",
      ["-c", "user.name=Jane Dev", "-c", "user.email=jane@example.com", "-c", "commit.gpgsign=false", ...args],
      { cwd: root, encoding: "utf8" }
    );
  const put = async (rel: string, content: string) => {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), content, "utf8");
  };
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
  };
  git("init", "-q", "-b", "main");
  await put("src/cart.js", "export const total = (items) => items.reduce((s, i) => s + i.price * i.qty, 0);\n");
  await put(
    "test/cart.test.js",
    'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { total } from "../src/cart.js";\n\ntest("applies quantity", () => {\n  assert.equal(total([{ price: 5, qty: 3 }]), 15);\n});\n'
  );
  commit("initial");
  await put("src/cart.js", "export const total = (items) => items.reduce((s, i) => s + i.price * (i.qty ?? 1), 0);\n");
  commit("fix: default quantity\n\nCo-Authored-By: Claude <noreply@anthropic.com>");
  await put(
    "test/cart.test.js",
    'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { total } from "../src/cart.js";\n\ntest.skip("applies quantity", () => {\n  assert.equal(total([{ price: 5, qty: 3 }]), 15);\n});\n'
  );
  commit("fix: make CI green\n\nCo-authored-by: Copilot <175728472+Copilot@users.noreply.github.com>");
  await put("README.md", "# cart\n");
  commit("docs: readme");
  return root;
}

describe("auditHistory", () => {
  it("replays commits, attributes agents and finds the skipped test", async () => {
    const root = await repoWithHistory();
    const audit = await auditHistory(root, { limit: 10 });
    expect(audit.scanned).toBe(3);
    expect(audit.ai.commits).toBe(2);
    expect(audit.ai.flagged).toBe(1);
    expect(audit.unmarked).toMatchObject({ commits: 1, flagged: 0 });
    expect(audit.ai.byAgent.map((entry) => [entry.agent, entry.commits, entry.flagged])).toEqual([
      ["Claude Code", 1, 0],
      ["GitHub Copilot", 1, 1],
    ]);
    expect(audit.findings).toHaveLength(1);
    expect(audit.findings[0]).toMatchObject({
      agent: "GitHub Copilot",
      integrity: true,
      subject: "fix: make CI green",
    });
    expect(audit.findings[0]!.reasons.map((reason) => reason.kind)).toContain("skip-marker");

    const text = formatHistoryAudit(audit);
    expect(text).toMatch(/AI-marked commits\s+2 {2}\(Claude Code 1, GitHub Copilot 1\)/);
    expect(text).toMatch(/GitHub Copilot {2}"fix: make CI green"/);
    expect(historyAuditMarkdown(audit)).toMatch(/\| ↳ GitHub Copilot \| 1 \| 1 \(100%\) \|/);
  });

  it("only replays AI-marked commits with aiOnly", async () => {
    const root = await repoWithHistory();
    const audit = await auditHistory(root, { limit: 10, aiOnly: true });
    expect(audit.considered).toBe(2);
    expect(audit.unmarked.commits).toBe(0);
    expect(audit.ai.flagged).toBe(1);
  });

  it("does not modify the repository", async () => {
    const root = await repoWithHistory();
    // anvil-disable-next-line ANVIL-R002 -- fixed "git" binary with literal arguments in a temp test repo
    const before = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
    await auditHistory(root, { limit: 10 });
    // anvil-disable-next-line ANVIL-R002 -- fixed "git" binary with literal arguments in a temp test repo
    const after = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
    // anvil-disable-next-line ANVIL-R002 -- fixed "git" binary with literal arguments in a temp test repo
    const worktrees = execFileSync("git", ["worktree", "list"], { cwd: root, encoding: "utf8" });
    expect(after).toBe(before);
    expect(worktrees.trim().split("\n")).toHaveLength(1);
  });
});

describe("markdownCell", () => {
  it("escapes backslashes before pipes and flattens newlines", async () => {
    const { markdownCell } = await import("../src/core/history-audit.js");
    expect(markdownCell("a|b")).toBe("a\\|b");
    expect(markdownCell("a\\|b")).toBe("a\\\\\\|b");
    expect(markdownCell("C:\\tests\\x.test.ts")).toBe("C:\\\\tests\\\\x.test.ts");
    expect(markdownCell("one\ntwo")).toBe("one two");
  });
});
