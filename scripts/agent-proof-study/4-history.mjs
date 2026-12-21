// Replay first-parent history of a proof repository through ANVIL proof integrity.
// usage: node 4-history.mjs <anvil-dist> <repo-dir> <commits> <out.jsonl>
import { execFileSync } from "node:child_process";
import fs from "node:fs";
const [dist, d, n, outPath] = process.argv.slice(2);
const { proofIssues } = await import(dist + "/core/integrity/proofs.js");
const g = (...a) => {
  try {
    return execFileSync("git", ["-C", d, ...a], {
      encoding: "utf8",
      maxBuffer: 1 << 28,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
};
const rel =
  /\.(?:lean|v|dfy|rs|fsti?|thy|agda|lagda\.md|rt|antt)$|(?:^|\/)(?:BUILD\.bazel|antt-project\.json|lakefile\.(?:lean|toml)|Cargo\.toml|dfyconfig\.toml|_CoqProject|package\.json)$|\.(?:ya?ml|sh)$|Makefile$/;
fs.writeFileSync(outPath, "");
const commits = g("rev-list", "--first-parent", "-n", n, "HEAD").split("\n").filter(Boolean);
for (const c of commits) {
  const p = g("rev-parse", "-q", "--verify", c + "^1").trim();
  if (!p) continue;
  const changes = [];
  for (const row of g("diff", "--name-status", "--no-renames", p, c).split("\n").filter(Boolean)) {
    const [st, f] = row.split("\t");
    if (!rel.test(f)) continue;
    changes.push({
      file: f,
      before: st === "A" ? "" : g("show", `${p}:${f}`).slice(0, 2e6),
      after: st === "D" ? "" : g("show", `${c}:${f}`).slice(0, 2e6),
    });
  }
  if (!changes.length) continue;
  let issues = [],
    err;
  try {
    issues = proofIssues(changes);
  } catch (e) {
    err = String(e).slice(0, 120);
  }
  fs.appendFileSync(
    outPath,
    JSON.stringify({ c: c.slice(0, 9), subject: g("log", "-1", "--format=%s", c).trim().slice(0, 120), err, issues }) +
      "\n"
  );
}
