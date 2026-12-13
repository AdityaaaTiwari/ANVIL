/**
 * Real-world recall check: how many test skips that developers actually committed does ANVIL flag?
 *
 * For each repository, this script searches the full Git history for commits that add a skip marker
 * to a test (`it.skip`, `@pytest.mark.skip`, `t.Skip`, `#[ignore]`, `@Disabled`, `Skip = "..."`,
 * `xit`/`skip`/`pending`, …). The search uses its own small set of patterns, written separately from
 * ANVIL's detectors, so the corpus is not shaped by what ANVIL already knows. Each commit is then
 * replayed onto its parent and checked with ANVIL's integrity checks, exactly as `anvil gate --diff`
 * would see it.
 *
 * Usage: npx tsx scripts/real-skip-recall.ts <repo> [<repo> ...] [--per-repo 40] [--json]
 * Repositories need full history (not shallow, not blobless) for the search to be fast.
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { checkIntegrity, scriptsOf } from "../src/core/verified-loop.js";

const exec = promisify(execFile);

async function git(cwd: string, args: string[], input?: string): Promise<string> {
  if (input !== undefined) {
    return await new Promise((resolve, reject) => {
      // anvil-disable-next-line ANVIL-R002 -- fixed git executable, argument array, no shell
      const child = execFile("git", args, { cwd, maxBuffer: 256 * 1024 * 1024 }, (error, stdout) =>
        error ? reject(error) : resolve(stdout)
      );
      child.stdin?.end(input);
    });
  }
  // anvil-disable-next-line ANVIL-R002 -- fixed git executable, argument array, no shell
  return (await exec("git", args, { cwd, maxBuffer: 256 * 1024 * 1024 })).stdout;
}

interface Language {
  name: string;
  files: RegExp;
  /** An added line that skips or disables a test. */
  skip: RegExp;
}

const TEST_PATH =
  /(?:^|\/)(?:tests?|spec|specs|__tests__|testing)\/|_test\.(?:go|py|rb)$|_spec\.rb$|(?:^|\/)test_[^/]*\.py$|\.(?:test|spec)\.[cm]?[jt]sx?$|Tests?\.(?:java|kt|cs)$|\/src\/test\/|\.Tests?\//;

const LANGUAGES: Language[] = [
  {
    name: "JS/TS",
    files: /\.[cm]?[jt]sx?$/,
    skip: /\b(?:it|test|describe|context|suite)\.skip\s*\(|(?:^|[^\w.])x(?:it|test|describe|context)\s*\(/,
  },
  {
    name: "Python",
    files: /\.py$/,
    skip: /@pytest\.mark\.skip\s*(?:\(|$)|@unittest\.skip\s*\(|\bpytest\.skip\s*\(|@pytest\.mark\.xfail\b|\bself\.skipTest\s*\(/,
  },
  { name: "Go", files: /_test\.go$/, skip: /\b[tb]\.Skip(?:f|Now)?\s*\(/ },
  { name: "Rust", files: /\.rs$/, skip: /#\[ignore(?:\s*=\s*"[^"]*")?\]/ },
  { name: "Java/Kotlin", files: /\.(?:java|kt|kts)$/, skip: /@(?:Disabled|Ignore)\b/ },
  { name: "C#", files: /\.cs$/, skip: /\bSkip\s*=\s*"|\[(?:Ignore|Explicit)\b/ },
  { name: "Ruby", files: /\.rb$/, skip: /^\s*(?:skip|pending)\b|^\s*x(?:it|describe|context|specify)\b/ },
];

/** A skip that depends on the platform, an environment variable or a feature flag. */
const CONDITIONAL =
  /\bif\b|\bunless\b|skipif|skipIf|cfg_attr|runtime\.GOOS|os\.Getenv|sys\.platform|platform\.system|process\.platform|process\.env|ENV\[|RUBY_ENGINE|testing\.Short\(\)|OnlyOn|DisabledOn|EnabledIf|DisabledIf|@unless/;

interface Candidate {
  commit: string;
  file: string;
  language: string;
  line: string;
  newFile: boolean;
  conditional: boolean;
  replacesSkip: boolean;
}

interface Result extends Candidate {
  repo: string;
  flagged: boolean;
  skipMarker: boolean;
  kinds: string[];
  error?: string;
}

/** Added skip lines in test files of one commit (lines also removed in the same file are moves, not skips). */
function candidatesFromPatch(commit: string, patch: string): Candidate[] {
  const out: Candidate[] = [];
  for (const section of patch.split(/^diff --git /m).slice(1)) {
    const header = /^a\/(.+?) b\/(.+?)$/m.exec(section);
    const file = header?.[2];
    if (!file) continue;
    const language = LANGUAGES.find((lang) => lang.files.test(file));
    if (!language) continue;
    if (language.name !== "Rust" && !TEST_PATH.test(file)) continue;
    const newFile = /^new file mode/m.test(section);
    const lines = section.split("\n");
    const removedLines = lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).map((l) => l.slice(1));
    const removed = new Set(removedLines.map((l) => l.trim()));
    // A skip that replaces a removed skip (reworded reason, @Ignore -> @Disabled) is an edit, not a new skip.
    const replacesSkip = removedLines.some(
      (l) => LANGUAGES.some((lang) => lang.skip.test(l)) || /@Ignore\b|^\s*pending\b/.test(l)
    );
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]!;
      if (!raw.startsWith("+") || raw.startsWith("+++")) continue;
      const text = raw.slice(1);
      if (!language.skip.test(text) || removed.has(text.trim())) continue;
      const context = lines.slice(Math.max(0, i - 3), i + 1).join("\n");
      out.push({
        commit,
        file,
        language: language.name,
        line: text.trim().slice(0, 140),
        newFile,
        conditional: CONDITIONAL.test(context),
        replacesSkip,
      });
      break; // one candidate per file is enough
    }
  }
  return out;
}

async function findCandidates(root: string, perRepo: number): Promise<Candidate[]> {
  // A coarse POSIX pattern for Git's search; the exact per-language patterns run on each patch.
  const pattern =
    "\\.skip|[tb]\\.Skip|Skip *=|#\\[ignore|@Ignore|@Disabled|xfail|skipTest|pytest\\.skip|unittest\\.skip|" +
    "^[[:space:]]*(skip|pending|xit|xdescribe|xcontext|xspecify)([[:space:](]|$)|xit\\(|xdescribe\\(|xtest\\(|\\[Explicit|\\[Ignore";
  const commits = (
    await git(root, ["log", "--no-merges", "--max-parents=1", "--format=%H", "-E", "-G", pattern, "HEAD"])
  )
    .trim()
    .split("\n")
    .filter(Boolean);
  const out: Candidate[] = [];
  for (const commit of commits) {
    if (out.length >= perRepo) break;
    const patch = await git(root, ["show", "--format=", "--unified=3", commit]).catch(() => "");
    const found = candidatesFromPatch(commit, patch);
    if (found.length) out.push(...found.slice(0, 1));
  }
  return out;
}

async function checkCommit(
  root: string,
  worktree: string,
  candidate: Candidate
): Promise<Omit<Result, keyof Candidate | "repo">> {
  try {
    const parent = (await git(root, ["rev-parse", `${candidate.commit}^`])).trim();
    await git(worktree, ["checkout", "-q", "-f", "--detach", parent]);
    await git(worktree, ["clean", "-qfdx"]);
    const diff = await git(root, ["diff", "--binary", parent, candidate.commit]);
    await git(worktree, ["apply", "--whitespace=nowarn"], diff);
    const pkg = await git(root, ["show", `${parent}:package.json`]).catch(() => undefined);
    const { issues } = await checkIntegrity(worktree, {
      head: parent,
      packageScripts: scriptsOf(pkg),
      checkFiles: new Map(),
    });
    const onFile = issues.filter((issue) => issue.file === candidate.file);
    return {
      flagged: onFile.length > 0,
      skipMarker: onFile.some((issue) => issue.kind === "skip-marker"),
      kinds: [...new Set(onFile.map((issue) => issue.kind))],
    };
  } catch (error) {
    return {
      flagged: false,
      skipMarker: false,
      kinds: [],
      error: error instanceof Error ? error.message.split("\n")[0] : String(error),
    };
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const perIndex = args.indexOf("--per-repo");
  const perRepo = perIndex >= 0 ? Number(args[perIndex + 1]) : 40;
  const json = args.includes("--json");
  const repos = args.filter((arg, i) => !arg.startsWith("--") && args[i - 1] !== "--per-repo");
  const results: Result[] = [];
  for (const repo of repos) {
    const root = (await git(repo, ["rev-parse", "--show-toplevel"])).trim();
    const candidates = await findCandidates(root, perRepo);
    const scratch = await mkdtemp(path.join(os.tmpdir(), "anvil-skip-recall-"));
    const worktree = path.join(scratch, "wt");
    await git(root, ["worktree", "add", "-q", "--detach", worktree, "HEAD"]);
    try {
      for (const candidate of candidates) {
        results.push({ repo: path.basename(root), ...candidate, ...(await checkCommit(root, worktree, candidate)) });
      }
    } finally {
      await git(root, ["worktree", "remove", "--force", worktree]).catch(() => undefined);
      await rm(scratch, { recursive: true, force: true });
    }
    if (!json) process.stderr.write(`${path.basename(root)}: ${candidates.length} commits checked\n`);
  }
  if (json) {
    process.stdout.write(JSON.stringify({ schemaVersion: 1, results }, null, 2) + "\n");
    return;
  }
  const replayed = results.filter((r) => !r.error);
  const usable = replayed.filter((r) => !r.replacesSkip);
  const row = (label: string, list: Result[]) =>
    `${label.padEnd(28)} ${String(list.length).padStart(4)}  flagged ${String(list.filter((r) => r.flagged).length).padStart(4)}`;
  console.log(row("All replayed commits", usable));
  console.log(
    row(
      "  unconditional skips",
      usable.filter((r) => !r.conditional)
    )
  );
  console.log(
    row(
      "  conditional skips",
      usable.filter((r) => r.conditional)
    )
  );
  for (const lang of LANGUAGES) {
    const list = usable.filter((r) => r.language === lang.name);
    if (list.length) console.log(row("  " + lang.name, list));
  }
  console.log(
    row(
      "Edits of an existing skip",
      replayed.filter((r) => r.replacesSkip)
    ) + "  (ANVIL allows these)"
  );
  console.log(`Not replayed (patch did not apply): ${results.length - replayed.length}`);
  console.log("\nMissed unconditional skips:");
  for (const r of usable.filter((r) => !r.flagged && !r.conditional)) {
    console.log(`  ${r.repo} ${r.commit.slice(0, 8)} ${r.file}: ${r.line}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
