/**
 * Recall of ANVIL's injection rules on five deliberately vulnerable apps (DVWA, PyGoat, RailsGoat,
 * NodeGoat, WebGoat), against a hand-labelled list of the flaws their authors put in their SQL,
 * command and code injection lessons: benchmarks/vuln-apps/ground-truth.json.
 *
 * A flaw counts as caught when `anvil review --all` reports any finding on its sink line or on one of
 * the lines that build the unsafe string. Findings elsewhere are counted but not judged: these apps
 * are full of other deliberate flaws, so they say nothing about precision. Precision is measured on
 * real projects instead (docs/field-test.md).
 *
 * Usage: npx tsx scripts/vuln-app-recall.ts <dir containing DVWA, pygoat, …> [--requests] [--json]
 * `--requests` uses request-ground-truth.json: request values that choose a file or a server, or end up in HTML or a loader.
 * Clone each app at the commit in the ground-truth file first.
 */
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { reviewProject } from "../src/core/code-review.js";

const exec = promisify(execFile);

interface Flaw {
  app: string;
  file: string;
  sinkLine: number;
  builderLines: number[];
  kind: string;
  category: string;
}
interface GroundTruth {
  categories: Record<string, string>;
  apps: Record<string, { repo: string; commit: string }>;
  flaws: Flaw[];
}

const here = path.dirname(fileURLToPath(import.meta.url));

export async function measure(appsDir: string, list = "ground-truth.json") {
  const truth = JSON.parse(
    await readFile(path.join(here, "..", "benchmarks", "vuln-apps", list), "utf8")
  ) as GroundTruth;
  const warnings: string[] = [];
  const results: Array<Flaw & { caught: boolean; rules: string[] }> = [];
  const otherFindings: Record<string, number> = {};
  for (const [app, meta] of Object.entries(truth.apps)) {
    const root = path.join(appsDir, app);
    try {
      // anvil-disable-next-line ANVIL-R002 -- fixed git executable, argument array, no shell
      const head = (await exec("git", ["rev-parse", "--short=7", "HEAD"], { cwd: root })).stdout.trim();
      if (!meta.commit.startsWith(head) && !head.startsWith(meta.commit))
        warnings.push(`${app} is at ${head}, ground truth was labelled at ${meta.commit}; line numbers may not match.`);
    } catch {
      warnings.push(`${app}: not found at ${root}`);
      continue;
    }
    const report = await reviewProject(root, { all: true });
    const flaws = truth.flaws.filter((f) => f.app === app);
    const used = new Set<number>();
    for (const flaw of flaws) {
      const lines = new Set([flaw.sinkLine, ...flaw.builderLines]);
      const hits = report.findings
        .map((f, i) => ({ f, i }))
        .filter(({ f }) => f.file === flaw.file && lines.has(f.line));
      hits.forEach(({ i }) => used.add(i));
      results.push({ ...flaw, caught: hits.length > 0, rules: [...new Set(hits.map(({ f }) => f.ruleId))] });
    }
    otherFindings[app] = report.findings.filter(
      (_, i) => !used.has(i) && report.findings[i]!.severity !== "low"
    ).length;
  }
  const byCategory: Record<string, { caught: number; total: number }> = {};
  for (const r of results) {
    const c = (byCategory[r.category] ??= { caught: 0, total: 0 });
    c.total++;
    if (r.caught) c.caught++;
  }
  const inScope = results.filter((r) => ["inline", "inline-multiline", "one-hop"].includes(r.category));
  return {
    total: { caught: results.filter((r) => r.caught).length, flaws: results.length },
    inScope: { caught: inScope.filter((r) => r.caught).length, flaws: inScope.length },
    byCategory,
    otherFindings,
    results,
    warnings,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith("--"));
  if (!dir) {
    process.stderr.write("Usage: npx tsx scripts/vuln-app-recall.ts <apps dir> [--requests] [--json]\n");
    process.exitCode = 1;
    return;
  }
  const out = await measure(
    path.resolve(dir),
    args.includes("--requests") ? "request-ground-truth.json" : "ground-truth.json"
  );
  if (args.includes("--json")) {
    process.stdout.write(JSON.stringify(out, null, 2) + "\n");
    return;
  }
  for (const w of out.warnings) process.stdout.write(`⚠ ${w}\n`);
  process.stdout.write(`Caught ${out.total.caught}/${out.total.flaws} labelled flaws`);
  process.stdout.write(` (${out.inScope.caught}/${out.inScope.flaws} of the line-local ones)\n\n`);
  for (const [cat, c] of Object.entries(out.byCategory))
    process.stdout.write(`  ${cat.padEnd(18)} ${c.caught}/${c.total}\n`);
  process.stdout.write(`\nMissed:\n`);
  for (const r of out.results.filter((x) => !x.caught))
    process.stdout.write(`  ${r.app} ${r.file}:${r.sinkLine} (${r.kind}, ${r.category})\n`);
  process.stdout.write(`\nOther high/medium findings (not judged): ${JSON.stringify(out.otherFindings)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
