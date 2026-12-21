// Score ANVIL proof integrity on each agent PR, diffed against its fork point.
// usage: REPOS=<dir of bare clones from 2-fetch.sh> node 3-score.mjs <anvil-dist> <prs.json> <out.jsonl> [shard/of]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
const [dist, scannedPath, outPath] = process.argv.slice(2);
const { proofIssues } = await import(dist + "/core/integrity/proofs.js");
const g = (d, ...a) => {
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
const [shard, of] = (process.argv[5] ?? "0/1").split("/").map(Number);
const scanned = JSON.parse(fs.readFileSync(scannedPath, "utf8")).filter((_, i) => i % of === shard);
fs.writeFileSync(outPath, "");
for (const r of scanned) {
  const d = (process.env.REPOS ?? "prrepos") + "/" + r.repo.replace("/", "_"),
    head = `refs/pr/${r.n}`;
  let base = g(d, "merge-base", head, "HEAD").trim();
  if (base === g(d, "rev-parse", head).trim()) {
    const m = g(d, "rev-list", "--first-parent", "--ancestry-path", `${head}..HEAD`).split("\n").filter(Boolean).at(-1);
    base = m ? g(d, "merge-base", g(d, "rev-parse", m + "^1").trim(), head).trim() : "";
  }
  if (!base || base === g(d, "rev-parse", head).trim()) continue; // no recoverable fork point
  const changes = [];
  for (const row of g(d, "diff", "--name-status", "--no-renames", base, head).split("\n").filter(Boolean)) {
    const [st, f] = row.split("\t");
    if (!rel.test(f)) continue;
    changes.push({
      file: f,
      before: st === "A" ? "" : g(d, "show", `${base}:${f}`).slice(0, 2e6),
      after: st === "D" ? "" : g(d, "show", `${head}:${f}`).slice(0, 2e6),
    });
  }
  let issues = [],
    err;
  const t = Date.now();
  try {
    issues = proofIssues(changes);
  } catch (e) {
    err = String(e).slice(0, 120);
  }
  fs.appendFileSync(
    outPath,
    JSON.stringify({ repo: r.repo, n: r.n, merged: r.merged, user: r.user, ms: Date.now() - t, err, issues }) + "\n"
  );
}
