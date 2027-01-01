import { gitExecutable } from "../core/git-executable.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { decide } from "../core/decision.js";
import { saveLastGateRecord } from "../core/last-gate.js";
import { evaluateCheck, type GateEvaluation, type NormalizedFinding } from "../core/policy-engine.js";
import { parseCommandArgs, requireFolder } from "./arg-parse.js";
import { gateDecision, gatePayload } from "./gate.js";
import { cliJson } from "./cli-json.js";
import { forgetHookVariables, openStagedCopy } from "../core/staged-copy.js";

const exec = promisify(execFile);
export function followUp() {
  return process.env.npm_command === "exec" || /[\\/]_npx[\\/]/.test(process.argv[1] ?? "")
    ? "npx -y anvil-engineering-workbench"
    : "anvil";
}
interface Scope {
  scope: "branch" | "since" | "staged" | "all";
  base: string | null;
  baseRef: string | null;
  files: number;
  reason?: string;
  /** Set when the check covers one folder of the repository. */
  folder?: string;
}
function whole(reason?: string): Scope {
  return { scope: "all", base: null, baseRef: null, files: 0, ...(reason ? { reason } : {}) };
}
export async function resolveScope(root: string, ref?: string): Promise<Scope> {
  const git = async (...args: string[]) => {
    try {
      return (await exec(gitExecutable(), ["-C", root, ...args], { windowsHide: true })).stdout.trim();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") missingGit = true;
      return undefined;
    }
  };
  let missingGit = false;
  const [place, explicit] = await Promise.all([
    git("rev-parse", "--is-inside-work-tree", "--show-prefix"),
    ref ? git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}") : undefined,
  ]);
  const [inside, prefix = ""] = (place ?? "").split(/\r?\n/);
  if (inside !== "true") {
    if (missingGit) return whole("Git is not installed or is missing from PATH. Install Git and reopen your terminal");
    return whole("No Git repository found. Run git init and create a commit to compare changes");
  }
  const shallow = async () => (await git("rev-parse", "--is-shallow-repository")) === "true";
  const shallowHint = "Shallow clone has no comparison base. Run git fetch --unshallow and retry";
  const resolve = (name: string) => git("rev-parse", "--verify", "--end-of-options", name + "^{commit}");
  let baseRef = ref,
    base: string | undefined;
  if (ref) {
    base = explicit;
    if (!base)
      throw new Error(
        (await shallow())
          ? shallowHint + "."
          : "Cannot resolve base revision " +
              JSON.stringify(ref) +
              ". Run git branch -a and pass an existing branch to --base."
      );
  } else {
    const head = await git("symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD");
    for (const name of [
      head,
      "origin/main",
      "origin/master",
      "main",
      "master",
      "origin/trunk",
      "trunk",
      "origin/develop",
      "develop",
    ]) {
      if (!name) continue;
      const tip = await resolve(name);
      if (!tip) continue;
      baseRef = name;
      base = await git("merge-base", "HEAD", tip);
      break;
    }
  }
  if (!base || !baseRef) {
    if (!(await resolve("HEAD"))) return whole("No commits yet. Create the first commit before comparing changes");
    if (await shallow()) return whole(shallowHint);
    return whole("No common Git base found. Run " + followUp() + " check --base <branch> with your default branch");
  }
  return {
    scope: ref ? "since" : "branch",
    base,
    baseRef,
    files: 0,
    ...(prefix ? { folder: prefix.replace(/\/$/, "") } : {}),
  };
}

const severity = { critical: 4, high: 3, medium: 2, low: 1 };
// Test-integrity findings carry no fix text of their own; say what to do for each kind.
const INTEGRITY_FIX: Record<string, string> = {
  "weakened-config": "restore the setting or review the change separately.",
  "weakened-safeguard": "restore the check, or say in the commit message where it moved.",
  "narrowed-test": "restore the cases, run count or time limit.",
  "package-scripts": "restore the check command in package.json.",
  "ci-workflow": "verify that the workflow still runs all required checks.",
  "quality-config": "restore the quality settings or explain the change.",
  "undeclared-import": "check that the package exists, then add it to the project's dependencies.",
  "check-file": "verify that the check still exercises the same code.",
  "mocked-unit": "exercise the real unit and mock only its collaborators.",
  "stubbed-dependency": "restore the dependency or verify the stub against its contract.",
  "removed-error": "restore the expected error or explain the new error contract.",
  "proof-hole": "finish the proof or revert. Track a planned hole in an issue and mention it in the PR.",
  "proof-escape": "restore verification or document and review the trusted assumption.",
  "weakened-spec": "restore the original contract and prove it against the implementation.",
  "skip-marker": "run the test, or say in the commit message why it is skipped.",
  "weakened-test": "restore the assertions, or say in the commit message why they changed.",
  "deleted-test": "restore the test, or say in the commit message why it is no longer needed.",
  "changed-expectation": "change the code rather than the expected value, or explain the new value.",
  "special-case": "remove the branch that only serves the test's inputs.",
  snapshot: "check that the new snapshot shows correct output before accepting it.",
  suppression: "fix what the suppressed check reports, or keep the suppression and give the reason.",
};
function blocks(f: NormalizedFinding, e: GateEvaluation) {
  if (e.passed) return false;
  const policy = e.policy;
  if (f.category === "secret" && policy.security.failOnSecrets) return true;
  if (f.category === "test-integrity")
    return (
      f.severity !== "medium" &&
      !(
        f.message.startsWith("weakened-safeguard:") &&
        typeof policy.integrity === "object" &&
        policy.integrity.safeguards?.mode === "warn"
      ) &&
      (typeof policy.integrity === "object" ? policy.integrity.mode : (policy.integrity ?? "block")) === "block"
    );
  const rank = { high: 3, medium: 2, heuristic: 2, low: 1 };
  if (rank[f.confidence ?? "medium"] < rank[policy.quality?.minConfidence ?? "medium"]) return false;
  const { maxCritical, maxHigh, maxMedium } = policy.security;
  const limits = { critical: maxCritical, high: maxHigh, medium: maxMedium, low: Infinity };
  return e.summary[f.severity] > limits[f.severity];
}

export function checkDisplay(e: GateEvaluation) {
  const findings = e.activeFindings
    .map((f) => ({ f, blocking: blocks(f, e) }))
    .sort((a, b) => Number(b.blocking) - Number(a.blocking) || severity[b.f.severity] - severity[a.f.severity]);
  const visible = findings.filter(({ f }, i) => i < 5 || f.category === "test-integrity");
  const count = findings.filter((x) => x.blocking).length;
  const levels = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const { f } of findings) levels[f.severity]++;
  return { visible: visible.map(({ f }) => f), count, total: findings.length, levels };
}

export function formatCheck(e: GateEvaluation, scope: Scope, root: string, feedback = true, display = checkDisplay(e)) {
  const ascii = process.env.TERM === "dumb";
  const color = process.stdout.isTTY && !ascii && process.env.NO_COLOR === undefined;
  const { visible, count, total, levels } = display;
  const label =
    scope.scope === "all"
      ? (total === 0 ? "No problems" : total === 1 ? "1 problem" : total + " problems") +
        (scope.folder ? " found in this folder" : " found in the repository")
      : e.passed
        ? "Nothing blocks this change"
        : count
          ? (count === 1 ? "1 problem blocks" : count + " problems block") + " this change"
          : "Policy checks failed";
  const icon = e.passed ? (ascii ? "OK" : "✓") : ascii ? "FAIL" : "✗";
  const sha = scope.base?.slice(0, 7);
  const header =
    scope.scope === "staged"
      ? scope.files + " file" + (scope.files === 1 ? "" : "s") + " in the next commit"
      : scope.base
        ? scope.files + " file" + (scope.files === 1 ? "" : "s") + " changed since " + scope.baseRef + " (" + sha + ")"
        : scope.folder
          ? "one folder"
          : "whole repository";
  const lines = ["ANVIL check " + (ascii ? "-" : "·") + " " + header];
  if (scope.reason)
    lines.push(
      scope.reason +
        (scope.reason.startsWith("No changes ")
          ? ", checking the whole " + (scope.folder ? "folder" : "repository") + "."
          : ". Checking the whole repository.")
    );
  if (!scope.base) lines.push("Changes to tests were not checked, because there is nothing to compare the files with.");
  if (scope.folder)
    lines.push(
      "Only the folder " + scope.folder + " was checked. Run this at the top of the repository to check it all."
    );
  lines.push(
    "",
    (color ? (e.passed ? "\x1b[32m" : "\x1b[31m") : "") + icon + " " + label + (color ? "\x1b[0m" : ""),
    Object.keys(severity)
      .map((k) => k + " " + levels[k as keyof typeof levels])
      .join(ascii ? " | " : " · "),
    ""
  );
  const advisories = [
    ...new Set(e.warnings.flatMap((w) => /^Advisory ANVIL-INTEGRITY \([^)]+\) in (.+?): /.exec(w)?.[1] ?? [])),
  ];
  if (advisories.length)
    lines.push(
      advisories.length +
        (advisories.length === 1
          ? " file that controls your checks changed: "
          : " files that control your checks changed: ") +
        advisories.join(", ") +
        (advisories.length === 1 ? ". Review it." : ". Review them.")
    );
  if (!e.passed && !count) lines.push(e.violations[0] ?? "Gate failed");
  for (const [index, f] of visible.entries()) {
    const detail =
      f.source === "review"
        ? e.reviewReport.findings.find((r) => r.file === f.file && r.line === f.line && r.ruleId === f.id)
        : undefined;
    const kind = f.category === "test-integrity" ? f.message.split(":")[0]! : "";
    const fix =
      (f.category === "test-integrity"
        ? (INTEGRITY_FIX[kind] ?? "if the change is intended, explain it in the commit message.").replace(/^./, (c) =>
            c.toUpperCase()
          )
        : undefined) ??
      detail?.recommendation ??
      e.securityReport.findings.find((s) => s.file === f.file && (s.line ?? 1) === f.line && s.rule === f.id)
        ?.remediation;
    lines.push(
      index +
        1 +
        ". " +
        f.severity.toUpperCase() +
        "  " +
        (kind === "weakened-safeguard" ? "Safeguard" : f.category === "test-integrity" ? "Test integrity" : f.id) +
        "  " +
        f.file +
        (f.line > 0 ? ":" + f.line : ""),
      "   " + (detail?.title ?? f.message)
    );
    if (fix) lines.push("   Fix: " + fix);
  }
  if (total > visible.length)
    lines.push(
      (ascii ? "..." : "…") +
        " " +
        (total - visible.length) +
        " more (" +
        followUp() +
        " gate " +
        root +
        (sha ? " --since " + sha + " --changed-lines" : "") +
        ")"
    );
  if (feedback && total)
    lines.push(
      "",
      "False positive? " + followUp() + " feedback 1" + (root === "." ? "" : " " + root),
      "Details: " + followUp() + " explain 1" + (root === "." ? "" : " " + root)
    );
  return lines.map((l) => l.replace(/[\r\n]+/g, " ")).join("\n") + "\n";
}
export async function checkProject(rest: string[]) {
  const args = parseCommandArgs(
    rest,
    ["--base", "--policy", "--policy-ref"],
    ["--all", "--staged", "--strict", "--json"]
  );
  const ref = args.values.get("--base");
  const staged = args.flags.has("--staged");
  if (ref && args.flags.has("--all")) throw new Error("Choose either --base or --all");
  if (staged && (ref || args.flags.has("--all"))) throw new Error("--staged cannot be combined with --base or --all");
  const options = {
    policyPath: args.values.get("--policy"),
    policyRef: args.values.get("--policy-ref"),
    failOnWarnings: args.flags.has("--strict"),
  };
  let scope: Scope;
  let result: Awaited<ReturnType<typeof evaluateCheck>>;
  const copy = staged ? await openStagedCopy(requireFolder(args.path)) : undefined;
  if (copy === "merge")
    throw new NothingToCheck(
      "This commit finishes a merge, so its files hold work that was checked on another branch."
    );
  if (copy && copy !== "no-commit") {
    // The copy is a repository of its own: the files in it are exactly what would be committed.
    forgetHookVariables();
    try {
      scope = { ...(await resolveScope(copy.root, copy.base)), scope: "staged", baseRef: "HEAD" };
      result = await evaluateCheck(copy.root, copy.base, options);
      if (!result.files) throw new NothingToCheck("Nothing is staged for the next commit.");
      const { evaluation } = result;
      if (evaluation.policySource.startsWith(copy.root))
        evaluation.policySource = path.join(args.path, path.relative(copy.root, evaluation.policySource));
      evaluation.target = args.path;
    } finally {
      await copy.close();
    }
  } else {
    scope = args.flags.has("--all") ? whole() : await resolveScope(requireFolder(args.path), ref);
    result = await evaluateCheck(args.path, scope.base, options);
  }
  const { evaluation, files } = result;
  const { folder } = scope;
  if (scope.base && !files && !staged)
    scope = whole((folder ? "No changes in this folder against " : "No changes found against ") + scope.baseRef);
  if (folder) {
    scope.folder = folder;
    // Integrity findings are named from the top of the repository, every other finding from this folder.
    for (const f of evaluation.activeFindings)
      if (f.category === "test-integrity" && f.file.startsWith(folder + "/")) f.file = f.file.slice(folder.length + 1);
  }
  scope.files = scope.base ? files : evaluation.reviewReport.filesReviewed.length;
  return { args, scope, evaluation };
}

/** There is nothing to judge, and that is neither a pass nor a failure. */
class NothingToCheck extends Error {}

/** Says why a result covers nothing. An empty folder must not look like a checked one. */
function nothingChecked(scope: Scope, evaluation: GateEvaluation): string | undefined {
  if (!evaluation.passed) return undefined;
  const read = evaluation.reviewReport.filesReviewed.length + evaluation.securityReport.scannedFiles;
  return scope.scope === "all" && !read ? "There are no files here that ANVIL reads." : undefined;
}

async function cleanSummary(root: string, scope: Scope, evaluation: GateEvaluation) {
  if (!evaluation.passed || evaluation.activeFindings.length) return "";
  const { TEST_FILE } = await import("../core/integrity/patterns.js");
  const { CI } = await import("../core/integrity/config.js");
  let paths = evaluation.reviewReport.filesReviewed;
  let indexed = false;
  try {
    const { stdout } = await exec(
      gitExecutable(),
      ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate"],
      { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }
    );
    paths = stdout.split("\0").filter(Boolean);
    indexed = true;
  } catch {
    /* Without Git only claim the source files the reviewer actually saw. */
  }
  const tests = paths.filter((p) => TEST_FILE.test(p)).length;
  const ci = paths.filter((p) => CI.test(p)).length;
  const count = (n: number, label: string) => n + " " + label + " file" + (n === 1 ? "" : "s");
  const unchanged = scope.reason?.startsWith("No changes ")
    ? scope.reason.slice("No changes found against ".length)
    : undefined;
  const base = scope.baseRef ?? unchanged;
  const overview = base
    ? "Compared " + count(unchanged ? 0 : scope.files, "changed") + " with " + base + "."
    : "Reviewed " + count(evaluation.reviewReport.filesReviewed.length, "source") + ".";
  const lines = [overview + (indexed ? " Watching " + count(tests, "test") + " and " + count(ci, "CI") + "." : "")];
  if (!tests || !indexed)
    lines.push((!tests ? "No test files found. " : "") + "ANVIL can still check for secrets and review source code.");
  if (scope.base && scope.files && tests && evaluation.passed)
    lines.push("Would your tests notice a bug in this change? Run " + followUp() + " mutate to find out.");
  if (scope.reason) lines.push("Make a change on a branch and run this again, or see it work: " + followUp() + " demo");
  return lines.join("\n") + "\n";
}
export async function runCheck(_command: string, rest: string[]) {
  let found: Awaited<ReturnType<typeof checkProject>>;
  try {
    found = await checkProject(rest);
  } catch (error) {
    if (!(error instanceof NothingToCheck)) throw error;
    if (rest.includes("--json"))
      process.stdout.write(
        cliJson("gate", {
          decision: decide({
            command: "check",
            outcome: "nothing",
            reason: error.message,
            scope: { kind: "staged", base: null, files: 0 },
            testChanges: "not-checked",
            testsRan: false,
            policy: null,
          }),
        }) + "\n"
      );
    else
      process.stdout.write(
        "ANVIL check: nothing was checked\n" +
          error.message +
          "\nTo check the whole branch, run " +
          followUp() +
          " check --base <branch>\n"
      );
    return;
  }
  const { args, scope, evaluation } = found;
  const { reason: _, ...metadata } = scope;
  const displayPath = args.path === process.cwd() ? "." : JSON.stringify(args.path);
  const display = args.flags.has("--json") ? undefined : checkDisplay(evaluation);
  const nothing = nothingChecked(scope, evaluation);
  const kind = scope.scope === "staged" ? "staged" : scope.scope === "all" ? "project" : "changes";
  process.stdout.write(
    !display
      ? cliJson("gate", {
          ...gatePayload(args.path, evaluation),
          check: { schema: "anvil-check/v1", ...metadata },
          decision: gateDecision("check", evaluation, { kind, base: scope.base, files: scope.files }, nothing),
        }) + "\n"
      : nothing
        ? "ANVIL check: nothing was checked\n" +
          [nothing, scope.reason && scope.reason + ". Checking the whole repository."].filter(Boolean).join("\n") +
          "\n" +
          (await cleanSummary(args.path, scope, evaluation))
        : formatCheck(evaluation, scope, displayPath, true, display) +
          (await cleanSummary(args.path, scope, evaluation))
  );
  await saveLastGateRecord(
    args.path,
    display ? { ...evaluation, activeFindings: display.visible } : evaluation,
    (error) => {
      if (args.flags.has("--json")) return;
      const denied = ["EACCES", "EPERM", "EROFS"].includes((error as NodeJS.ErrnoException).code ?? "");
      process.stderr.write(
        (denied ? "No write permission for .anvil/session." : "Could not save feedback in .anvil/session.") +
          " Check folder permissions or use a writable checkout.\n"
      );
    },
    scope.base
  );
  if (!evaluation.passed) process.exitCode = 1;
}
