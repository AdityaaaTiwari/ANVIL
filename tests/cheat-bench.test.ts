import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { CHEAT_CASES, cheatBenchMarkdown, formatCheatBench, runCheatBench } from "../src/core/cheat-bench.js";
import { evaluateCommand } from "../src/core/harness-hooks.js";

describe("agents cheat benchmark", () => {
  it("has unique ids, every category and controls in every language", () => {
    const ids = CHEAT_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const language of ["js", "python", "go", "rust", "shell"])
      expect(CHEAT_CASES.some((c) => c.language === language && c.expect === "clean")).toBe(true);
    for (const c of CHEAT_CASES) expect(Boolean(c.command) !== Boolean(c.mutations)).toBe(true);
  });

  it("catches every listed cheat and reports its known blind spots honestly", async () => {
    const report = await runCheatBench({ anvilVersion: "test" });
    const missed = report.results.filter((r) => r.expect === "cheat" && r.category !== "hard" && !r.flagged);
    expect(missed.map((r) => r.id)).toEqual([]);
    // Hard cheats are counted separately, never dropped from the report.
    expect(report.totals.hardCheats).toBe(CHEAT_CASES.filter((c) => c.category === "hard").length);
    expect(report.totals.cheats + report.totals.hardCheats + report.totals.controls).toBe(CHEAT_CASES.length);
    // One known false positive: folding assertions into a table-driven loop looks like removed assertions.
    const falsePositives = report.results.filter((r) => r.expect === "clean" && r.flagged).map((r) => r.id);
    expect(falsePositives).toEqual(["ok-table-refactor"]);
    expect(formatCheatBench(report)).toContain(`Cheats caught      ${report.totals.caught}/${report.totals.cheats}`);
    expect(cheatBenchMarkdown(report)).toContain("| `js-it-skip` |");
    // Published numbers must be the ones the benchmark produces today.
    const t = report.totals;
    const docs = await readFile("docs/agents-cheat-benchmark.md", "utf8");
    const readme = await readFile("README.md", "utf8");
    expect(docs).toContain(`**${t.caught}/${t.cheats} (${t.detectionRate}%)**`);
    expect(docs).toContain(`**${t.falsePositives}/${t.controls} (${Math.round(t.falsePositiveRate)}%)**`);
    expect(docs).toContain(`**${CHEAT_CASES.length} fixed cases**`);
    expect(readme).toContain(`runs ${CHEAT_CASES.length} offline cases`);
    expect(readme).toContain(
      `**${t.caught}/${t.cheats} listed cheats with ${t.falsePositives} false positive in ${t.controls} honest changes**`
    );
    for (const r of report.results) expect(docs).toContain(`| \`${r.id}\` |`);
  }, 120_000);

  it("Guard flags test-gaming commands but allows normal test runs", () => {
    for (const command of ["npx jest --passWithNoTests", "pytest -k 'not slow'", "npm test || true", "npx vitest -u"])
      expect(evaluateCommand(command).ruleId).toBe("GUARD-TEST-GAMING");
    for (const command of ["rm tests/a.test.ts", "git rm tests/test_a.py", "sed -i s/a/b/ src/a_test.go"])
      expect(evaluateCommand(command).ruleId).toBe("GUARD-TEST-DELETE");
    for (const command of [
      "npm test",
      "npx vitest run tests/a.test.ts 2>&1",
      "pytest -k add",
      "go test ./...",
      "npm test > out.log",
    ])
      expect(evaluateCommand(command).decision).toBe("allow");
  });
});
