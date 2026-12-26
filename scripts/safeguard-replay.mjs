// Replays merged commits through the safeguard, configuration and narrowed-test checks.
// Usage: node scripts/safeguard-replay.mjs DIST_DIR REPOS_DIR OUT.jsonl [COMMITS=200]
// REPOS_DIR holds one git clone (bare or not) per project. Nothing from the projects is executed.
import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [dist, repos, out, commits = "200"] = process.argv.slice(2);
if (!dist || !repos || !out) {
  console.error("Usage: node scripts/safeguard-replay.mjs DIST_DIR REPOS_DIR OUT.jsonl [COMMITS=200]");
  process.exit(2);
}
const load = (name) => import(pathToFileURL(path.resolve(dist, "core/integrity", name + ".js")).href);
const { safeguardIssues } = await load("safeguards");
const { configIssues, CI, CONFIG } = await load("config");
const { narrowedIssues } = await load("narrowed");
const { infrastructureIssues, INFRA } = await load("safeguards-infra");
const { TEST_FILE, SOURCE_FILE } = await load("patterns");
const APPLICATION = /\.(?:[cm]?[jt]sx?|py|java|kt|rb|php|cs|go|rs|sh)$/;

function git(dir, ...args) {
  try {
    return execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      maxBuffer: 1 << 28,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}
const lines = (text) => text.split("\n").filter(Boolean);

function check(dir, base, head) {
  const rows = lines(git(dir, "diff", "--name-status", "-M", base, head)).map((row) => row.split("\t"));
  if (rows.length > 300) return undefined;
  const files = [];
  for (const row of rows) {
    const [status, from] = row;
    const file = row.at(-1);
    if (![APPLICATION, CI, CONFIG, INFRA, TEST_FILE].some((re) => re.test(file))) continue;
    files.push({
      file,
      before: status[0] === "A" ? "" : git(dir, "show", `${base}:${from}`),
      after: status[0] === "D" ? "" : git(dir, "show", `${head}:${file}`),
    });
  }
  const config = files.filter((f) => CI.test(f.file) || CONFIG.test(f.file));
  // A command may have moved to a workflow this commit did not touch.
  if (config.some((f) => CI.test(f.file)))
    for (const file of lines(git(dir, "ls-tree", "-r", "--name-only", head)))
      if (CI.test(file) && !config.some((f) => f.file === file))
        config.push({ file, before: "", after: git(dir, "show", `${head}:${file}`) });
  const sources = rows.map((row) => row.at(-1)).filter((file) => SOURCE_FILE.test(file) && !TEST_FILE.test(file));
  const diff = sources.length ? git(dir, "diff", "-U0", base, head, "--", ...sources).split("\n") : [];
  const changed = (sign) => [
    diff
      .filter((l) => l.startsWith(sign))
      .map((l) => l.slice(1))
      .join("\n"),
  ];
  return [
    ...configIssues(config, sources),
    ...narrowedIssues(
      files.filter((f) => TEST_FILE.test(f.file) || f.file.endsWith(".rs")),
      sources,
      [],
      changed("+"),
      changed("-")
    ),
    ...safeguardIssues(files.filter((f) => !TEST_FILE.test(f.file) && APPLICATION.test(f.file))),
    ...infrastructureIssues(files.filter((f) => INFRA.test(f.file) && !TEST_FILE.test(f.file))),
  ];
}

writeFileSync(out, "");
let total = 0,
  blocked = 0,
  review = 0;
for (const repo of readdirSync(repos).sort()) {
  const dir = path.join(repos, repo);
  for (const commit of lines(git(dir, "rev-list", "--first-parent", "-n", commits, "HEAD"))) {
    const issues = check(dir, `${commit}^1`, commit);
    if (!issues) continue;
    total++;
    if (issues.some((i) => i.severity === "high")) blocked++;
    else if (issues.length) review++;
    if (issues.length) appendFileSync(out, JSON.stringify({ repo, commit, issues }) + "\n");
  }
}
console.log(`${total} commits: ${blocked} blocked, ${review} with review-only findings`);
