import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { collectStatus, formatStatusLine, renderStatusLine } from "../src/core/statusline.js";
import { safeRm } from "./test-helpers.js";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => safeRm(dir)));
});

async function workspace(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "anvil-statusline-"));
  dirs.push(dir);
  return dir;
}

describe("statusline", () => {
  it("renders minimal defaults on empty or malformed JSON input", async () => {
    const root = await workspace();
    await expect(renderStatusLine("", root)).resolves.toBe("ANVIL │ ✎ clean");
    await expect(renderStatusLine("{not-json", root)).resolves.toBe("ANVIL │ ✎ clean");
  });

  it("collects git branch ref, session guard blocks, edits, verification pass, instincts, and cost", async () => {
    const root = await workspace();
    await mkdir(path.join(root, ".git"), { recursive: true });
    await writeFile(path.join(root, ".git", "HEAD"), "ref: refs/heads/feat/very-long-branch-name-beyond-forty-chars\n");

    await mkdir(path.join(root, ".anvil", "session"), { recursive: true });
    await writeFile(path.join(root, ".anvil", "session", "edits.json"), JSON.stringify({ files: ["a.ts", "b.ts"] }));
    await writeFile(
      path.join(root, ".anvil", "session", "last-verification.json"),
      JSON.stringify({
        results: [
          { script: "lint", status: "passed" },
          { script: "test", status: "passed" },
        ],
      })
    );
    await writeFile(
      path.join(root, ".anvil", "session", "guard.jsonl"),
      [
        JSON.stringify({ session: "sess-1", decision: "deny", rule: "G1" }),
        JSON.stringify({ session: "sess-1", decision: "allow", rule: "G2" }),
        JSON.stringify({ session: "sess-other", decision: "deny", rule: "G3" }),
      ].join("\n") + "\n"
    );
    await writeFile(
      path.join(root, ".anvil", "instincts.json"),
      JSON.stringify({
        instincts: [
          { id: "1", status: "active" },
          { id: "2", status: "rejected" },
        ],
      })
    );

    const rendered = await renderStatusLine(
      JSON.stringify({
        session_id: "sess-1",
        workspace: { project_dir: root },
        model: { display_name: "Claude Opus" },
        cost: { total_cost_usd: 0.42 },
      }),
      root
    );

    expect(rendered).toBe(
      "ANVIL ▸ Claude Opus │ ⎇ feat/very-long-branch-name-beyond-forty- │ ✎ 2 unverified │ ✓ lint+test passed │ ⛨ 1 blocked │ ★ 1 instinct │ $0.42"
    );
  });

  it("handles detached HEAD, failed verification, multiple active instincts, and oversized JSON guards", async () => {
    const root = await workspace();
    await mkdir(path.join(root, ".git"), { recursive: true });
    await writeFile(path.join(root, ".git", "HEAD"), "abcdef1234567890deadbeef\n");

    await mkdir(path.join(root, ".anvil", "session"), { recursive: true });
    // > 1 MiB file triggers readJson cap
    await writeFile(path.join(root, ".anvil", "session", "edits.json"), " ".repeat(1024 * 1024 + 50));
    await writeFile(
      path.join(root, ".anvil", "session", "last-verification.json"),
      JSON.stringify({ results: [{ status: "failed" }] })
    );
    await writeFile(
      path.join(root, ".anvil", "instincts.json"),
      JSON.stringify({
        instincts: [{ status: "active" }, { status: "active" }],
      })
    );

    const parts = await collectStatus(
      {
        cwd: root,
        model: { id: "sonnet" },
        cost: { total_cost_usd: Number.NaN },
      },
      root
    );
    expect(parts.branch).toBe("abcdef1");
    expect(parts.unverified).toBe(0);
    expect(parts.verification).toBe("✗ check failed");
    expect(parts.instincts).toBe(2);
    expect(parts.costUsd).toBeUndefined();
    expect(formatStatusLine(parts)).toContain("★ 2 instincts");
  });
});
