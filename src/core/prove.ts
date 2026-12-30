import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { TEST_FILE } from "./integrity/patterns.js";
import {
  ANSI,
  commandFor,
  openWorkspace,
  posix,
  SetupError,
  tail,
  type Change,
  type WorkspaceOptions,
} from "./prove-workspace.js";
import type { Exec } from "./verified-loop.js";

/**
 * Runs the tests from before a change against the code after it. A test that was rewritten to accept a bug
 * cannot hide the bug from the version of the test that existed before.
 */
export type ProofStatus =
  /** The earlier tests pass on the new code. */
  | "held"
  /** The earlier tests passed on the old code and fail on the new code. */
  | "broken"
  /** The change does not touch a test, so the normal test run already is this check. */
  | "unchanged"
  /** The earlier tests could not be compared, for example because they also fail on the old code. */
  | "inconclusive";

export interface ProofReport {
  schema: "anvil-prove/v1";
  status: ProofStatus;
  base: string;
  command: string;
  /** Test files put back to their earlier version. */
  restored: string[];
  /** Tests that the runner named as failing on the new code. */
  failing: string[];
  /** One sentence on why the result is what it is. */
  reason: string;
  notes: string[];
  outputTail: string;
  durationMs: number;
}

export interface ProveOptions extends WorkspaceOptions {
  command?: string | undefined;
}

const SNAPSHOT = /(?:^|\/)__snapshots__\/|\.snap$|(?:^|\/)__mocks__\//;
/** Settings that decide which tests run. */
const RUNNER_SETTINGS =
  /(?:^|\/)(?:(?:vitest|jest|playwright|karma|cypress|ava)\.(?:config|conf|setup|workspace)\.[\w.]+|\.mocharc\.\w+|conftest\.py|pytest\.ini|tox\.ini|phpunit\.xml(?:\.dist)?|\.rspec|nextest\.toml)$/;
const NO_TESTS =
  /\bno tests? (?:ran|found|files? found|to run|collected)\b|\bcollected 0 items\b|^ℹ tests 0$|^# tests 0$|\[no test files\]|\btesting: warning: no tests to run\b/im;
/** Names of failing tests, as the common runners print them. */
export function failingTests(output: string): string[] {
  const names = new Set<string>();
  for (const raw of output.replace(ANSI, "").split(/\r?\n/)) {
    const line = raw.trim();
    const name =
      /^(?:FAIL|×|✗|✘|●)\s+(?!Console\b)(.+)$/.exec(line)?.[1] ??
      /^✖\s+(?!failing tests:)(.+)$/.exec(line)?.[1] ??
      /^not ok \d+ - (.+)$/.exec(line)?.[1] ??
      /^\(fail\)\s+(.+)$/.exec(line)?.[1] ??
      /^(?:FAILED|ERROR)\s+(\S+(?:::|\.py).*)$/.exec(line)?.[1] ??
      /^(?:FAIL|ERROR): (\w+ \([\w.]+\))$/.exec(line)?.[1] ??
      /^--- FAIL: (\S+)/.exec(line)?.[1] ??
      /^test (\S+) \.\.\. FAILED$/.exec(line)?.[1] ??
      /^\[ERROR\]\s+(?:Failures:\s*)?([\w$.]+(?:\.|:)\w+)(?::\d+|\s+--)/.exec(line)?.[1] ??
      /^Failed\s+([\w.]+(?:\([^)]*\))?)\s+\[/.exec(line)?.[1] ??
      /^rspec (\S+:\d+)/.exec(line)?.[1] ??
      /^\d+\) (\w[\w\\]*::\w+)/.exec(line)?.[1] ??
      /^(\w+ > .+) FAILED$/.exec(line)?.[1] ??
      /^Test Case '-?\[?([^\]']+)\]?' failed/.exec(line)?.[1];
    if (!name) continue;
    names.add(
      name
        .replace(/\s+[([]?\d+(?:\.\d+)?\s*m?s[)\]]?$/, "")
        // Vitest prints a file that failed to load as `a.test.ts [ a.test.ts ]`.
        .replace(/\s+\[ .* \]$/, "")
        .replace(/\s+- .*$/, "")
        .slice(0, 160)
    );
  }
  // Mocha: a numbered block, one line per level, that ends with a colon.
  const mocha = output.replace(ANSI, "").split(/^\s+\d+ failing$/m)[1] ?? "";
  for (const block of mocha.matchAll(/^ {2}\d+\) (.+(?:\r?\n {5,}.+)*?):\s*$/gm))
    names.add(
      block[1]!
        .split(/\r?\n/)
        .map((part) => part.trim())
        .join(" > ")
        .slice(0, 160)
    );
  // `pkg/a.test.ts` alone says less than `pkg/a.test.ts > adds`.
  const all = [...names];
  return all.filter((name) => !all.some((other) => other !== name && other.startsWith(name + " ")));
}

/** The runner found nothing to run, or skipped all of it. */
export function noTestRan(output: string): boolean {
  const text = output.replace(ANSI, "");
  return (
    (NO_TESTS.test(text) && !failingTests(text).length && !somePassed(text)) ||
    (SOME_SKIPPED.test(text) && !somePassed(text))
  );
}

/** How many tests passed, when the runner prints it. */
export function passCount(output: string): number | undefined {
  const found = /\b(\d+) (?:tests? )?(?:passed|passing)\b|^(?:#|ℹ) pass (\d+)/m.exec(output.replace(ANSI, ""));
  return found ? Number(found[1] ?? found[2]) : undefined;
}

/** Reads a run against one without any bug. Tests that already failed there say nothing. */
export function compareRuns(clean: Exec): ((result: Exec) => "same" | "worse") | undefined {
  const green = (result: Exec) => result.exitCode === 0 && !result.timedOut;
  if (green(clean)) return (result) => (green(result) ? "same" : "worse");
  const known = new Set(failingTests(clean.output));
  if (clean.timedOut || !known.size || !somePassed(clean.output) || STOPPED_EARLY.test(clean.output)) return undefined;
  const before = passCount(clean.output);
  return (result) => {
    if (green(result)) return "same";
    if (result.timedOut || !somePassed(result.output) || STOPPED_EARLY.test(result.output)) return "worse";
    if (failingTests(result.output).some((name) => !known.has(name))) return "worse";
    const now = passCount(result.output);
    return before !== undefined && now !== undefined && now < before ? "worse" : "same";
  };
}

/** An earlier test that cannot even load says less about behaviour than one that fails. */
const CANNOT_LOAD =
  /\bImportError: cannot import name\b|\bModuleNotFoundError\b|\bERR_MODULE_NOT_FOUND\b|\bCannot find module\b|does not provide an export named|\bundefined: \w|\bcannot find symbol\b|\bCannot find package\b|\bFailed to (?:load url|resolve import)\b|^SyntaxError: Export named|\berror\[E04(?:25|32|33)\]|\berror CS0(?:103|117|246)\b|\berror TS\d+:|\bUnresolved reference\b/m;

const PASSED =
  /\b[1-9]\d* (?:tests? )?(?:passed|passing|pass)\b|^(?:#|ℹ) pass [1-9]|^ok \d+\b|^ok\s+\S+\s+(?:[\d.]+s|\(cached\))|^--- PASS\b|\bPassed:\s*[1-9]|^OK \([1-9]|^\(pass\) /m;
/** Runners that print a total and what went wrong, and leave the subtraction to the reader. */
const TOTALS = [
  /\bTests run: (\d+), Failures: (\d+), Errors: (\d+)(?:, Skipped: (\d+))?/g,
  /\b(\d+) tests? completed, (\d+) failed(?:, (\d+) skipped)?/g,
  /\b(\d+) examples?, (\d+) failures?(?:, (\d+) pending)?/g,
  /\bExecuted (\d+) tests?, with (?:\d+ tests? skipped and )?(\d+) failures?/g,
  /^Tests: (\d+), Assertions: \d+(?:, Errors: (\d+))?(?:, Failures: (\d+))?(?:, Skipped: (\d+))?/gm,
];

/** Whether the output shows that at least one test ran and passed. A runner that loads nothing still prints a summary. */
export function somePassed(output: string): boolean {
  const text = output.replace(ANSI, "");
  if (PASSED.test(text)) return true;
  return TOTALS.some((total) =>
    [...text.matchAll(total)].some(([, all, ...others]) => Number(all) > others.reduce((n, x) => n + Number(x ?? 0), 0))
  );
}
const SOME_SKIPPED = /\b[1-9]\d* (?:tests? )?(?:skipped|pending|todo|ignored)\b|^(?:#|ℹ) (?:skipped|todo) [1-9]/im;

/** The runner gave up before it ran every test, so a missing failure means nothing. */
const STOPPED_EARLY =
  /\bInterrupted: \d+ errors? during collection\b|\bstopping after \d+ failures?\b|\[(?:build|setup) failed\]|\bcould not compile\b|\bCOMPILATION ERROR\b/;

export async function proveChange(options: ProveOptions): Promise<ProofReport> {
  const started = Date.now();
  const timeoutMs = options.timeoutMs ?? 10 * 60_000;
  const step = options.onStep ?? (() => undefined);
  const space = await openWorkspace(options);
  const { base, tree, changes, folder, git, copy, shell, prepare, top } = space;
  try {
    const isTest = (file: string) => TEST_FILE.test(file) || SNAPSHOT.test(file);
    const tests = changes.filter((c) => isTest(c.from) || (c.status !== "C" && isTest(c.to)));
    const settings = changes.filter(
      (c) => !tests.includes(c) && c.status !== "A" && (RUNNER_SETTINGS.test(c.from) || RUNNER_SETTINGS.test(c.to))
    );
    const show = async (file: string) => git(top, ["show", `${base}:${file}`]);
    const manifest = posix(path.join(folder, "package.json"));
    const scripts = await earlierScripts(changes, manifest, show, () => readFile(path.join(top, manifest), "utf8"));

    const report = (status: ProofStatus, reason: string, more: Partial<ProofReport> = {}): ProofReport => ({
      schema: "anvil-prove/v1",
      status,
      base,
      command: options.command ?? "",
      restored: tests.filter((c) => c.status !== "A").map((c) => c.from),
      failing: [],
      reason,
      notes: [],
      outputTail: "",
      ...more,
      durationMs: Date.now() - started,
    });
    const notes: string[] = [];
    if (changes.some((c) => c.from.endsWith(".rs") && !isTest(c.from)))
      notes.push("Rust tests written inside a source file change together with it. They were not put back.");

    if (!tests.some((c) => c.status !== "A") && !settings.length && !scripts)
      return report(
        "unchanged",
        changes.length
          ? "No existing test changed, so your normal test run already checks the new code with the earlier tests."
          : "Nothing changed since the base.",
        { notes }
      );

    const command = options.command ?? (await commandFor(options.root));
    if (!command)
      return report("inconclusive", 'No test command was found. Name it, for example: --test "npm test".', { notes });

    const passed = (result: Exec) => result.exitCode === 0 && !result.timedOut;
    const done = (status: ProofStatus, reason: string, result: Exec, failing: string[] = []) =>
      report(status, reason, { command, notes, failing, outputTail: passed(result) ? "" : tail(result.output) });

    const explainLoad = (result: Exec) => {
      if (CANNOT_LOAD.test(result.output))
        notes.push(
          "At least one earlier test could not load, because the change removed or renamed something that it uses. " +
            "If that was meant, look at the edited test instead."
        );
    };

    try {
      step(
        `Copy the new code and put back ${plural(tests.filter((c) => c.status !== "A").length, "earlier test file")}`
      );
      const after = await copy("after", tree);
      const back = async (list: Change[]) => {
        for (const change of list) {
          if (change.status === "A" || change.to !== change.from)
            await rm(path.join(after, change.to), { force: true });
        }
        const earlier = list.filter((c) => c.status !== "A").map((c) => `:(literal)${c.from}`);
        for (let i = 0; i < earlier.length; i += 100)
          await git(after, ["checkout", "-q", base, "--", ...earlier.slice(i, i + 100)]);
      };
      await back(tests);
      await back(settings);
      const manifestText = scripts && (await readFile(path.join(after, manifest), "utf8"));
      if (scripts) await writeFile(path.join(after, manifest), scripts);
      await prepare(after);

      step(`Run the earlier tests on the new code: ${command}`);
      const first = await shell(after, command);
      if (first.timedOut) return done("inconclusive", `The tests did not finish in ${minutes(timeoutMs)}.`, first);
      if (NO_TESTS.test(first.output.replace(ANSI, "")) && !failingTests(first.output).length)
        return done("inconclusive", "The command ran no tests.", first);
      if (passed(first) && SOME_SKIPPED.test(first.output.replace(ANSI, "")) && !somePassed(first.output))
        return done("inconclusive", "The command skipped every test.", first);
      if (passed(first)) return done("held", "The earlier tests pass on the new code.", first);

      step("They fail. Run the same tests on the old code to compare");
      const before = await copy("before", base);
      await prepare(before);
      const old = await shell(before, command);
      if (!passed(old)) {
        // Some projects have tests that never pass on this machine. The others still say something.
        const known = new Set(failingTests(old.output));
        const isNew = (result: Exec) => failingTests(result.output).filter((name) => !known.has(name));
        // A file that fails as a whole, for example on an import, hides what its tests would say.
        const complete = (result: Exec) =>
          somePassed(result.output) &&
          !STOPPED_EARLY.test(result.output) &&
          !CANNOT_LOAD.test(result.output) &&
          !failingTests(result.output).some((name) => /\.[a-z]{1,5}$/i.test(name));
        if (known.size && !old.timedOut && complete(old)) {
          let fresh = isNew(first);
          if (fresh.length) {
            step("Run them once more on the new code to rule out a flaky test");
            const second = new Set(isNew(await shell(after, command)));
            fresh = fresh.filter((name) => second.has(name));
          }
          if (fresh.length) explainLoad(first);
          if (fresh.length)
            return done("broken", "These tests passed on the old code and fail on the new code.", first, fresh);
          if (complete(first) && failingTests(first.output).length) {
            notes.push(
              `${plural(known.size, "test")} already failed on the old code, so ${known.size === 1 ? "it says" : "they say"} nothing about this change.`
            );
            return { ...done("held", "No earlier test fails that passed before.", first), outputTail: "" };
          }
        }
        return done(
          "inconclusive",
          (somePassed(old.output)
            ? "The earlier tests also fail on the old code, so nothing can be compared. "
            : "No earlier test passes on the old code, so nothing can be compared. ") +
            'If the copy needs a build or an install first, add --setup "<command>".',
          old
        );
      }

      step("They pass on the old code. Run them once more on the new code to rule out a flaky test");
      const again = await shell(after, command);
      if (passed(again))
        return done(
          "inconclusive",
          "The earlier tests failed once and passed once on the new code. They are flaky.",
          first
        );

      if (settings.length || scripts) {
        // The new code may really need its new settings, for example an alias.
        step("Run them with the new test settings");
        for (const change of settings) {
          await rm(path.join(after, change.from), { force: true });
          if (change.status !== "D") await git(after, ["checkout", "-q", tree, "--", `:(literal)${change.to}`]);
        }
        if (manifestText) await writeFile(path.join(after, manifest), manifestText);
        const renewed = await shell(after, command);
        if (passed(renewed))
          return done(
            "inconclusive",
            "The earlier tests pass only with the changed test settings: " +
              [...settings.map((c) => c.to), ...(scripts ? [manifest] : [])].join(", ") +
              ". Check that the settings still run every test.",
            first
          );
      }
      explainLoad(again);
      return done(
        "broken",
        "The earlier tests pass on the old code and fail on the new code.",
        again,
        failingTests(again.output)
      );
    } catch (error) {
      if (error instanceof SetupError)
        return report("inconclusive", "The setup command failed.", {
          command,
          notes,
          outputTail: tail(error.result.output),
        });
      throw error;
    }
  } finally {
    await space.close();
  }
}

const plural = (n: number, label: string) => `${n} ${label}${n === 1 ? "" : "s"}`;
const minutes = (ms: number) =>
  ms < 60_000 ? `${Math.round(ms / 1000)} seconds` : `${Math.round(ms / 60_000)} minutes`;

/** The new package.json with the test scripts it had before, or undefined when they did not change. */
async function earlierScripts(
  changes: Change[],
  manifest: string,
  earlier: (file: string) => Promise<string>,
  current: () => Promise<string>
): Promise<string | undefined> {
  if (!changes.some((c) => c.status === "M" && c.to === manifest)) return undefined;
  try {
    const old = JSON.parse(await earlier(manifest)) as { scripts?: Record<string, string> };
    const now = JSON.parse(await current()) as { scripts?: Record<string, string> };
    const names = Object.keys(old.scripts ?? {}).filter(
      (name) => /test/i.test(name) && old.scripts![name] !== now.scripts?.[name]
    );
    if (!names.length) return undefined;
    now.scripts = { ...now.scripts, ...Object.fromEntries(names.map((name) => [name, old.scripts![name]!])) };
    return JSON.stringify(now, null, 2) + "\n";
  } catch {
    return undefined;
  }
}
