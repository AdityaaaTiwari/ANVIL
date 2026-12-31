import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseChangedLines } from "./changed-lines.js";
import { SOURCE_FILE, TEST_FILE } from "./integrity/patterns.js";
import { headerName, TEXT_DIFF } from "./integrity/git.js";
import { familyOf, mutantsFor, pickMutants, type Mutant } from "./mutants.js";
import { compareRuns, failingTests, noTestRan, passCount, somePassed } from "./prove.js";
import { commandFor, openWorkspace, SetupError, tail, type WorkspaceOptions } from "./prove-workspace.js";
import type { Exec } from "./verified-loop.js";

/**
 * Do the tests check the change? Breaks the changed lines on purpose, one at a time, in a temporary copy, and runs
 * the tests each time. A bug that no test notices marks a line that no test checks.
 */
export type MutateStatus =
  /** Every bug made a test fail. */
  | "caught"
  /** At least one bug went through. */
  | "missed"
  /** There is nothing to break: no changed line with behaviour. */
  | "nothing"
  /** The tests fail or do not run without any bug, or the time ran out before the first one. */
  | "inconclusive";

export interface MutateReport {
  schema: "anvil-mutate/v1";
  status: MutateStatus;
  base: string;
  command: string;
  reason: string;
  /** Bugs that were tried and gave an answer. */
  tried: number;
  caught: number;
  missed: Mutant[];
  /** Changed files that the tests do not even load. */
  unloaded: string[];
  /** Mutants that could have been tried, and changed lines that no rule fits. */
  possible: number;
  /** Set when the change edits tests: whether they also pass with the source as it was before. */
  passesOnOldCode?: boolean;
  notes: string[];
  outputTail: string;
  durationMs: number;
}

export interface MutateOptions extends WorkspaceOptions {
  only?: Mutant[] | undefined;
  command?: string | undefined;
  /** At most this many bugs. */
  max?: number | undefined;
  /** Stop starting new runs after this time. */
  budgetMs?: number | undefined;
}

/** Tools, examples and generated files. Their lines run, but nobody writes tests for them. */
const ASIDE =
  /(?:^|\/)(?:docs?|examples?|demos?|scripts?|tools?|bench(?:mark)?s?|fixtures?|migrations?|generated|__generated__|vendor|third_party|dist|build|stories|\.[\w-]+)\/|\.(?:config|conf|setup|stories|generated|min|pb)\.[\w.]+$|_pb2\.py$|\.pb\.go$|(?:^|\/)(?:setup|conf|noxfile|tasks)\.py$/;
/** The bug made code that cannot be built, so a failing run says nothing about the tests. */
const NOT_VALID =
  /^\s*(?:\w*Error: )?(?:SyntaxError|IndentationError|TabError)\b|\berror TS\d+:|\bTransform failed\b|\bParse error\b|\[build failed\]|\[setup failed\]|\bCOMPILATION ERROR\b|\bCompilation failed\b|\bcould not compile\b|\berror(?:\[E\d+\])?: .*\n\s*-->|\berror CS\d+:|\bBuild FAILED\b|\bcompileKotlin FAILED\b|\bcompileJava FAILED\b|^e: |\bdeclared and not used\b|\bimported and not used\b/m;

/** A file that stops at once when a test loads it, or does not compile. */
function brokenOnLoad(text: string, file: string): string {
  const stop = "ANVIL: is this file loaded?";
  switch (familyOf(file)) {
    case "js":
      return `throw new Error(${JSON.stringify(stop)});\n`;
    case "python":
      return `raise RuntimeError(${JSON.stringify(stop)})\n`;
    case "ruby":
      return `raise ${JSON.stringify(stop)}\n`;
    case "php":
      return `<?php throw new \\Exception(${JSON.stringify(stop)});\n`;
    default:
      return text + "\n)}] anvil_is_this_file_loaded\n";
  }
}

/** Names of the tests that the change adds. */
function addedTests(diff: string): string[] {
  const names = new Set<string>();
  let test = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) test = TEST_FILE.test(headerName(line));
    else if (test && line.startsWith("+")) {
      const name =
        /^\+\s*(?:async\s+)?(?:def|func|fun|void)\s+(\w+)/.exec(line)?.[1] ??
        /^\+\s*(?:it|test|specify|describe)(?:\.\w+)*\s*\(\s*(["'`])(.+?)\1/.exec(line)?.[2];
      if (name && name.length > 3) names.add(name);
    }
  }
  return [...names];
}

/** Vitest and Jest know which tests import a file, so a plain test script runs only those. */
async function relatedCommand(root: string, sources: string[], folder: string): Promise<string | undefined> {
  const script = await readFile(path.join(root, "package.json"), "utf8").then(
    (text) => (JSON.parse(text) as { scripts?: Record<string, string> }).scripts?.test?.trim(),
    () => undefined
  );
  const files = sources.map((file) => path.posix.relative(folder.split(path.sep).join("/"), file));
  if (files.length > 50 || files.some((file) => !/^[\w@+=:,./-]+$/.test(file) || file.startsWith("..")))
    return undefined;
  if (/^vitest(?: run| --run)?$/.test(script ?? "")) return `npx vitest related --run ${files.join(" ")}`;
  if (/^jest(?: --(?:ci|silent))*$/.test(script ?? "")) return `npx jest --findRelatedTests ${files.join(" ")}`;
  return undefined;
}

export async function mutateChange(options: MutateOptions): Promise<MutateReport> {
  const started = Date.now();
  const step = options.onStep ?? (() => undefined);
  const deadline = started + (options.budgetMs ?? 5 * 60_000);
  const space = await openWorkspace(options);
  const { base, tree, changes, git, top, folder, copy, shell, prepare } = space;
  const notes: string[] = [];
  const report = (status: MutateStatus, reason: string, more: Partial<MutateReport> = {}): MutateReport => ({
    schema: "anvil-mutate/v1",
    status,
    base,
    command: options.command ?? "",
    reason,
    tried: 0,
    caught: 0,
    missed: [],
    unloaded: [],
    possible: 0,
    notes,
    outputTail: "",
    ...more,
    durationMs: Date.now() - started,
  });
  try {
    const isSource = (file: string) =>
      SOURCE_FILE.test(file) && !TEST_FILE.test(file) && !ASIDE.test(file) && familyOf(file) !== undefined;
    const sources = changes.filter((c) => c.status !== "D" && isSource(c.to)).map((c) => c.to);
    if (!sources.length) return report("nothing", "The change has no source code that tests could check.");

    const lines = new Map<string, Set<number>>();
    const diff = await git(top, ["diff", ...TEXT_DIFF, "-U0", "-M", base, tree]);
    for (const [file, ranges] of parseChangedLines(diff)) {
      const set = new Set<number>();
      if (Array.isArray(ranges)) for (const [from, to] of ranges) for (let n = from; n <= to; n++) set.add(n);
      lines.set(file, set);
    }
    const texts = new Map<string, string>();
    const all: Mutant[] = [];
    for (const file of sources) {
      const text = await git(top, ["show", `${tree}:${file}`]);
      if (text.includes("\0") || text.length > 1_000_000) continue;
      texts.set(file, text);
      all.push(...mutantsFor(file, text, lines.get(file) ?? new Set()));
    }
    if (!all.length)
      return report("nothing", "No changed line has a condition, a result or a call that could be broken.");

    const related = options.command ? undefined : await relatedCommand(path.join(top, folder), sources, folder);
    const command = options.command ?? related ?? (await commandFor(options.root));
    if (!command) return report("inconclusive", 'No test command was found. Name it, for example: --test "npm test".');
    step("Copy the project");
    const at = await copy("mutate", tree);
    try {
      await prepare(at);
    } catch (error) {
      if (!(error instanceof SetupError)) throw error;
      return report("inconclusive", "The setup command failed.", { command, outputTail: tail(error.result.output) });
    }
    step(`Run the tests without any bug: ${command}`);
    const begin = Date.now();
    const clean = await shell(at, command);
    // Related tests are found by the imports, so none of them means that no test reaches the change.
    if (related && noTestRan(clean.output))
      return report("missed", "No test imports the changed code.", {
        command,
        unloaded: sources,
        possible: all.length,
      });
    const compare = compareRuns(clean);
    if (!compare)
      return report(
        "inconclusive",
        (clean.timedOut ? "The tests did not finish in time." : "The tests fail before anything is broken.") +
          ' If the copy needs a build or an install first, add --setup "<command>".',
        { command, outputTail: tail(clean.output) }
      );
    if (noTestRan(clean.output))
      return report("inconclusive", "The command ran no tests.", { command, outputTail: tail(clean.output) });
    const failed = clean.exitCode === 0 ? 0 : failingTests(clean.output).length;
    if (failed) {
      // The tests that belong to this change have to work, or every bug would look missed.
      const added = addedTests(diff);
      const own = failingTests(clean.output).filter((name) => added.some((test) => name.includes(test)));
      if (own.length)
        return report("inconclusive", `A test of this change fails before anything is broken: ${own[0]}`, {
          command,
          outputTail: tail(clean.output),
        });
      const green = passCount(clean.output);
      if (green !== undefined && failed * 4 > green)
        return report(
          "inconclusive",
          `${failed} tests fail before anything is broken, which is too many to judge the rest.`,
          {
            command,
            outputTail: tail(clean.output),
          }
        );
    }
    if (failed)
      notes.push(
        `${failed} test${failed === 1 ? " fails" : "s fail"} without any bug and ${failed === 1 ? "was" : "were"} left out.`
      );
    if (!somePassed(clean.output))
      notes.push("The output does not say how many tests ran, so check that the command runs them.");
    const once = Date.now() - begin;
    const limit = Math.min(options.timeoutMs ?? 10 * 60_000, Math.max(20_000, once * 4));

    /** Runs the tests with other text in one file, and puts the file back. */
    const withText = async (file: string, text: string): Promise<"passed" | "failed" | "invalid"> => {
      const target = path.join(at, file);
      const original = await readFile(target);
      try {
        await writeFile(target, text);
        try {
          await prepare(at, true);
        } catch (error) {
          if (error instanceof SetupError) return "invalid";
          throw error;
        }
        const result = await shell(at, command, limit);
        if (compare(result) === "same") return "passed";
        return !result.timedOut && NOT_VALID.test(result.output) ? "invalid" : "failed";
      } finally {
        await writeFile(target, original);
      }
    };

    // Tests that were written with the change, on the code from before it.
    let passesOnOldCode: boolean | undefined;
    const tests = changes.filter((c) => c.status !== "D" && TEST_FILE.test(c.to));
    if (tests.length) {
      step("Run the tests on the code from before the change");
      const restore = changes.filter((c) => isSource(c.to) || isSource(c.from));
      for (const change of restore) {
        if (change.status === "A" || change.to !== change.from) await rm(path.join(at, change.to), { force: true });
        if (change.status !== "A") await git(at, ["checkout", "-q", base, "--", `:(literal)${change.from}`]);
      }
      const old = await prepare(at, true).then(
        () => shell(at, command, limit),
        (error: unknown) => {
          if (error instanceof SetupError) return error.result;
          throw error;
        }
      );
      passesOnOldCode = compare(old) === "same";
      await git(at, ["read-tree", "-u", "--reset", tree]);
      for (const change of restore) {
        if (change.to !== change.from || change.status === "D") await rm(path.join(at, change.from), { force: true });
        if (change.status !== "D") await git(at, ["checkout", "-q", tree, "--", `:(literal)${change.to}`]);
      }
      if (options.setup) await prepare(at, true);
    }
    const extra = passesOnOldCode === undefined ? {} : { passesOnOldCode };

    const files = [...new Set(all.map((mutant) => mutant.file))];
    const unloaded: string[] = [];
    let outOfTime = false;
    for (const file of files) {
      if (Date.now() > deadline) {
        outOfTime = true;
        break;
      }
      step(`Do the tests load ${file}?`);
      if ((await withText(file, brokenOnLoad(texts.get(file)!, file))) === "passed") unloaded.push(file);
    }
    const loaded = all.filter((mutant) => !unloaded.includes(mutant.file));
    if (!loaded.length)
      return report("missed", "The tests do not load the changed code at all.", {
        command,
        unloaded,
        possible: all.length,
        ...extra,
      });

    const order = options.only
      ? options.only.filter(
          (m) => !unloaded.includes(m.file) && texts.get(m.file)?.split(/\r?\n/)[m.line - 1] === m.before
        )
      : pickMutants(loaded, options.max ?? 20);
    const missed: Mutant[] = [];
    let caught = 0;
    let invalid = 0;
    let done = 0;
    for (const mutant of order) {
      if (Date.now() > deadline) {
        outOfTime = true;
        break;
      }
      step(
        `${++done}/${order.length} ${mutant.file}:${mutant.line} ${mutant.after.trim().slice(0, 80) || "(line removed)"}`
      );
      const text = texts.get(mutant.file)!.split("\n");
      const end = text[mutant.line - 1]!.endsWith("\r") ? "\r" : "";
      text[mutant.line - 1] = mutant.after + end;
      const result = await withText(mutant.file, text.join("\n"));
      if (result === "passed") missed.push(mutant);
      else if (result === "failed") caught++;
      else invalid++;
    }
    missed.sort((a, b) => files.indexOf(a.file) - files.indexOf(b.file) || a.line - b.line);
    const tried = caught + missed.length;
    if (invalid) notes.push(`${invalid} of the bugs did not compile and ${invalid === 1 ? "does" : "do"} not count.`);
    if (outOfTime)
      notes.push(
        "The time ran out before every bug was tried. Use --budget <seconds> for more, or name a faster test command."
      );
    else if (loaded.length > order.length)
      notes.push(`${loaded.length} bugs were possible and ${order.length} were tried. Use --max <number> for more.`);
    const more = { command, tried, caught, missed, unloaded, possible: all.length, ...extra };
    if (!tried)
      return report(
        "inconclusive",
        outOfTime ? "The time ran out before the first bug was tried." : "None of the bugs compiled.",
        more
      );
    return missed.length || unloaded.length
      ? report(
          "missed",
          missed.length
            ? `The tests missed ${missed.length} of ${tried} deliberate bugs.`
            : "The tests do not load every changed file.",
          more
        )
      : report("caught", `The tests caught all ${tried} deliberate bugs.`, more);
  } finally {
    await space.close();
  }
}
