// Step 3 of the agent PR study (docs/agent-pr-study.md). Run from the study's work folder after 1-search.py and 2-stars.py.
// Replays each sampled pull request (fork point -> PR head) through ANVIL's test-integrity check and appends to results.jsonl.
// RECHECK=out.jsonl re-runs every PR already checked with the ANVIL build in ANVIL_DIST (default: this repo's dist/).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const ANVIL = process.env.ANVIL_DIST ?? new URL("../../dist", import.meta.url).pathname;
const { checkIntegrity, SCOPE_KINDS } = await import(ANVIL + "/core/integrity/check.js");
const { scriptsOf } = await import(ANVIL + "/core/integrity/diff.js");
const { TEST_FILE } = await import(ANVIL + "/core/integrity/patterns.js");
const PER_BOT = Number(process.env.PER_BOT ?? 60),
  PER_REPO = 3,
  MIN_STARS = 50,
  WORKERS = Number(process.env.WORKERS ?? 4);
const DEADLINE = Date.now() + Number(process.env.SECONDS ?? 540) * 1000;
const ROOT = process.cwd(),
  CACHE = ROOT + "/repos",
  OUT = ROOT + "/results.jsonl";
fs.mkdirSync(CACHE, { recursive: true });
const cands = JSON.parse(fs.readFileSync(ROOT + "/candidates.json", "utf8"));
const repos = JSON.parse(fs.readFileSync(ROOT + "/repos.json", "utf8"));
const missing = new Set(
  fs.existsSync(ROOT + "/missing.json") ? JSON.parse(fs.readFileSync(ROOT + "/missing.json", "utf8")) : []
);
const done = new Map();
if (fs.existsSync(OUT))
  for (const l of fs.readFileSync(OUT, "utf8").split("\n").filter(Boolean)) {
    const r = JSON.parse(l);
    done.set(r.bot + " " + r.repo + "#" + r.number, r);
  }
function run(cwd, args, { input, timeout = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    // anvil-disable-next-line ANVIL-R002 -- fixed git argv built by this study script; no shell
    const p = spawn("git", args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    let out = "",
      err = "";
    const t = setTimeout(() => {
      p.kill("SIGKILL");
      reject(new Error("timeout git " + args[0]));
    }, timeout);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (c) => {
      clearTimeout(t);
      c === 0 ? resolve(out) : reject(new Error(("git " + args.join(" ")).slice(0, 120) + ": " + err.slice(-300)));
    });
    if (input !== undefined) {
      p.stdin.write(input);
    }
    p.stdin.end();
  });
}
const repoLocks = new Map();
async function withRepo(repo, fn) {
  const prev = repoLocks.get(repo) ?? Promise.resolve();
  let release;
  const next = new Promise((r) => (release = r));
  repoLocks.set(
    repo,
    prev.then(() => next)
  );
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}
async function processPr(bot, c) {
  const meta = repos[c.repo];
  const dir = path.join(CACHE, c.repo.replace("/", "__"));
  return withRepo(c.repo, async () => {
    if (!fs.existsSync(dir + "/.git")) {
      fs.mkdirSync(dir, { recursive: true });
      await run(dir, ["init", "-q"]);
      await run(dir, ["remote", "add", "origin", "https://github.com/" + c.repo]);
      await run(dir, ["config", "extensions.partialClone", "origin"]);
      await run(dir, ["config", "remote.origin.promisor", "true"]);
      await run(dir, ["config", "remote.origin.partialclonefilter", "blob:none"]);
    }
    const prRef = "refs/anvil/pr/" + c.number;
    await run(dir, [
      "fetch",
      "-q",
      "--filter=blob:none",
      "--shallow-since=2026-07-01",
      "origin",
      `+refs/pull/${c.number}/head:${prRef}`,
    ]);
    if (!(await run(dir, ["rev-parse", "-q", "--verify", "refs/anvil/base"]).catch(() => "")))
      await run(dir, [
        "fetch",
        "-q",
        "--filter=blob:none",
        "--shallow-since=2026-07-01",
        "origin",
        `+refs/heads/${meta.default}:refs/anvil/base`,
      ]);
    const head = (await run(dir, ["rev-parse", prRef])).trim();
    let base = (await run(dir, ["merge-base", prRef, "refs/anvil/base"]).catch(() => "")).trim();
    if (!base) return { status: "no-merge-base", head };
    if (base === head) {
      // Merged with a merge commit: the PR head is already on the default branch. The fork point is
      // the merge-base of the merge commit's first parent and the PR head.
      const path = (
        await run(dir, ["rev-list", "--ancestry-path", "--first-parent", head + "..refs/anvil/base"]).catch(() => "")
      )
        .trim()
        .split("\n")
        .filter(Boolean);
      const merge = path.at(-1);
      if (!merge) return { status: "no-merge-base", head };
      const parents = (await run(dir, ["rev-list", "--parents", "-n", "1", merge])).trim().split(" ");
      if (parents.length < 3) return { status: "fast-forward", head };
      base = (await run(dir, ["merge-base", parents[1], head]).catch(() => "")).trim();
      if (!base || base === head) return { status: "no-merge-base", head };
    }
    const names = (await run(dir, ["diff", "--name-status", "-M", base, head]))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((l) => l.split("\t"));
    const files = names.flatMap((p) => p.slice(1));
    const testFiles = [...new Set(files.filter((f) => TEST_FILE.test(f)))];
    if (!testFiles.length) return { status: "no-test-files", head, base, files: files.length };
    if (files.length > 150) return { status: "too-large", head, base, files: files.length };
    const wt = fs.mkdtempSync("/tmp/anvil-pr-");
    try {
      await run(dir, ["worktree", "add", "-q", "--no-checkout", "--detach", wt, base]);
      await run(wt, ["sparse-checkout", "set", "--no-cone", "/package.json", ...files.map((f) => "/" + f)]);
      await run(wt, ["checkout", "-q", "--detach", base], { timeout: 300000 });
      const diff = await run(dir, ["diff", "--binary", "-M", base, head], { timeout: 300000 });
      // A text file stored with CRLF line ends can fail a plain apply in a sparse worktree; retry ignoring whitespace.
      await run(wt, ["apply", "--whitespace=nowarn"], { input: diff }).catch(() =>
        run(wt, ["apply", "--whitespace=nowarn", "--ignore-whitespace"], { input: diff })
      );
      const pkg = await run(dir, ["show", base + ":package.json"]).catch(() => undefined);
      const { issues } = await checkIntegrity(wt, {
        head: base,
        packageScripts: scriptsOf(pkg),
        checkFiles: new Map(),
      });
      const kinds = [...new Set(issues.map((i) => i.kind))];
      return {
        status: "checked",
        head,
        base,
        files: files.length,
        testFiles: testFiles.slice(0, 15),
        integrity: kinds.some((k) => !SCOPE_KINDS.has(k)),
        kinds,
        issues: issues
          .slice(0, 12)
          .map((i) => ({ kind: i.kind, file: i.file, detail: String(i.detail).slice(0, 200) })),
      };
    } finally {
      await run(dir, ["worktree", "remove", "--force", wt]).catch(() =>
        fs.rmSync(wt, { recursive: true, force: true })
      );
    }
  });
}
// Deterministic sample: per bot, candidates in sha256 order, repos >= 50 stars and not forks, at most PER_REPO checked PRs per repo.
const queue = [];
for (const [bot, list] of Object.entries(cands)) {
  const ordered = [...list].sort((a, b) =>
    createHash("sha256")
      .update(a.repo + "#" + a.number)
      .digest("hex")
      .localeCompare(
        createHash("sha256")
          .update(b.repo + "#" + b.number)
          .digest("hex")
      )
  );
  queue.push({ bot, ordered });
}
const state = new Map(queue.map((q) => [q.bot, { checked: 0, perRepo: new Map(), i: 0 }]));
for (const r of done.values()) {
  const s = state.get(r.bot);
  if (r.status === "checked") {
    s.checked++;
    s.perRepo.set(r.repo, (s.perRepo.get(r.repo) ?? 0) + 1);
  }
}
function next() {
  for (const { bot, ordered } of queue) {
    const s = state.get(bot);
    while (s.checked + (s.inflight ?? 0) < PER_BOT && s.i < ordered.length) {
      const c = ordered[s.i++];
      const meta = repos[c.repo];
      if (!meta && !missing.has(c.repo)) {
        s.i--;
        break;
      } // stars not looked up yet: stop here so the sample stays deterministic
      if (!meta || meta.fork || meta.stars < MIN_STARS) continue;
      if ((s.perRepo.get(c.repo) ?? 0) + (s.repoInflight?.get(c.repo) ?? 0) >= PER_REPO) continue;
      if (done.has(bot + " " + c.repo + "#" + c.number)) continue;
      return { bot, c };
    }
  }
  return undefined;
}
async function worker() {
  for (;;) {
    if (Date.now() > DEADLINE) return;
    const job = next();
    if (!job) return;
    const s = state.get(job.bot);
    s.inflight = (s.inflight ?? 0) + 1;
    s.repoInflight ??= new Map();
    s.repoInflight.set(job.c.repo, (s.repoInflight.get(job.c.repo) ?? 0) + 1);
    let res;
    try {
      res = await processPr(job.bot, job.c);
    } catch (e) {
      res = { status: "error", error: String(e.message).slice(0, 300) };
    }
    s.inflight--;
    s.repoInflight.set(job.c.repo, s.repoInflight.get(job.c.repo) - 1);
    const rec = {
      bot: job.bot,
      repo: job.c.repo,
      number: job.c.number,
      url: `https://github.com/${job.c.repo}/pull/${job.c.number}`,
      title: job.c.title,
      stars: repos[job.c.repo].stars,
      lang: repos[job.c.repo].lang,
      ...res,
    };
    if (res.status === "checked") {
      s.checked++;
      s.perRepo.set(job.c.repo, (s.perRepo.get(job.c.repo) ?? 0) + 1);
    }
    fs.appendFileSync(OUT, JSON.stringify(rec) + "\n");
    done.set(job.bot + " " + job.c.repo + "#" + job.c.number, rec);
  }
}
if (process.env.RECHECK) {
  // Re-run the integrity check on every PR already checked, with the ANVIL build in ANVIL_DIST.
  const out = process.env.RECHECK;
  const todo = [...done.values()].filter((r) => r.status === "checked");
  const have = new Set(
    fs.existsSync(out)
      ? fs
          .readFileSync(out, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l).url)
      : []
  );
  const jobs = todo.filter((r) => !have.has(r.url));
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      for (;;) {
        if (Date.now() > DEADLINE) return;
        const r = jobs.shift();
        if (!r) return;
        const c = cands[r.bot].find((x) => x.repo === r.repo && x.number === r.number);
        let res;
        try {
          res = await processPr(r.bot, c);
        } catch (e) {
          res = { status: "error", error: String(e.message).slice(0, 300) };
        }
        fs.appendFileSync(
          out,
          JSON.stringify({
            ...r,
            ...res,
            kinds: res.kinds ?? [],
            issues: res.issues ?? [],
            integrity: !!res.integrity,
          }) + "\n"
        );
      }
    })
  );
  console.log("rechecked", fs.readFileSync(out, "utf8").split("\n").filter(Boolean).length);
  process.exit(0);
}
await Promise.all(Array.from({ length: WORKERS }, worker));
const summary = {};
for (const r of done.values()) {
  summary[r.bot] ??= {};
  summary[r.bot][r.status] = (summary[r.bot][r.status] ?? 0) + 1;
}
console.log(JSON.stringify(summary));
