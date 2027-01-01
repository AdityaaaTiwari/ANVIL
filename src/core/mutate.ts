import { readFile, rm, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import { parseChangedLines } from "./changed-lines.js";
import { SOURCE_FILE, TEST_FILE } from "./integrity/patterns.js";
import { headerName, TEXT_DIFF } from "./integrity/git.js";
import { familyOf, mutantsFor, pickMutants, type Mutant } from "./mutants.js";
import { detectTestCommands } from "./test-command.js";
import { compareRuns, failingTests, noTestRan, passCount, somePassed } from "./prove.js";
import {
  commandFor,
  openWorkspace,
  SetupError,
  tail,
  type Workspace,
  type WorkspaceOptions,
} from "./prove-workspace.js";
import { OutOfTime, untilDeadline, useCopy, type Answer, type Ask, type Copy, type Verdict } from "./mutate-copy.js";
import { nearTests, openSuite, wholeSuite, type Near, type Suite, type Whole } from "./mutate-focus.js";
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
  /** The command that ran before the tests, named by the user or found by ANVIL. */
  setup?: string;
  reason: string;
  /** Bugs that were tried and gave an answer. */
  tried: number;
  caught: number;
  missed: Mutant[];
  /** Bugs that the tests next to the change let through, when the time ran out before all tests were asked. */
  unsettled: Mutant[];
  /** Bugs with which the tests did not finish. No test failed, so they count neither as caught nor as missed. */
  timedOut: Mutant[];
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
  command?: string | undefined;
  /** Try only these bugs, from an earlier run, and nothing else about the change. */
  only?: Mutant[] | undefined;
  /** At most this many bugs. */
  max?: number | undefined;
  /** Stop starting new runs after this time. */
  budgetMs?: number | undefined;
  /** Copies in which the tests next to the change run at the same time. */
  jobs?: number | undefined;
}

/** An answer that ends the run early. */
class Settled extends Error {
  constructor(
    readonly status: MutateStatus,
    reason: string,
    readonly more: Partial<MutateReport> = {}
  ) {
    super(reason);
  }
}

/** Everything that the steps of one run share. */
interface Run {
  options: MutateOptions;
  /** With the build that ANVIL found itself. */
  settings: MutateOptions;
  space: Workspace;
  suite: Suite;
  /** Set when the command asks Vitest or Jest for the tests that import the change. */
  related: boolean;
  copy: Copy;
  sources: string[];
  texts: Map<string, string>;
  all: Mutant[];
  diff: string;
  notes: string[];
  limit: number;
  late: () => boolean;
  step: (message: string) => void;
}

/** Tools, examples and generated files. Their lines run, but nobody writes tests for them. */
const ASIDE =
  /(?:^|\/)(?:docs?|examples?|demos?|scripts?|tools?|bench(?:mark)?s?|fixtures?|migrations?|generated|__generated__|vendor|third_party|dist|build|stories|\.[\w-]+)\/|\.(?:config|conf|setup|stories|generated|min|pb)\.[\w.]+$|_pb2\.py$|\.pb\.go$|(?:^|\/)(?:setup|conf|noxfile|tasks)\.py$|^(?:build|gulpfile|Gruntfile)\.[cm]?[jt]s$/;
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

/** The script that builds a Node.js project. */
async function buildCommand(root: string): Promise<string | undefined> {
  const found = (await detectTestCommands(root))[0];
  if (found?.ecosystem !== "node") return undefined;
  const scripts = await readFile(path.join(root, "package.json"), "utf8").then(
    (text) => (JSON.parse(text) as { scripts?: Record<string, string> }).scripts,
    () => undefined
  );
  return scripts?.build ? `${found.command[0]} run build` : undefined;
}

/** Why a run without any bug cannot be compared with the others. */
function unusable(clean: Exec, added: string[], built: boolean): string | undefined {
  const hint = built ? "" : ' If the copy needs a build or an install first, add --setup "<command>".';
  if (!compareRuns(clean))
    return (clean.timedOut ? "The tests did not finish in time." : "The tests fail before anything is broken.") + hint;
  if (noTestRan(clean.output)) return "The command ran no tests.";
  if (clean.exitCode === 0) return undefined;
  const failing = failingTests(clean.output);
  // The tests that belong to this change have to work, or every bug would look missed.
  const own = failing.find((name) => added.some((test) => name.includes(test)));
  if (own) return `A test of this change fails before anything is broken: ${own}`;
  const green = passCount(clean.output);
  return green !== undefined && failing.length * 4 > green
    ? `${failing.length} tests fail before anything is broken, which is too many to judge the rest.${hint}`
    : undefined;
}

const isSource = (file: string) =>
  SOURCE_FILE.test(file) && !TEST_FILE.test(file) && !ASIDE.test(file) && familyOf(file) !== undefined;
const placeOf = (mutant: Mutant) =>
  `${mutant.file}:${mutant.line} ${mutant.after.trim().slice(0, 80) || "(line removed)"}`;

/** The changed lines that can be broken. */
async function findMutants({ git, top, base, tree, changes }: Workspace, only?: Mutant[]) {
  const sources = changes.filter((c) => c.status !== "D" && isSource(c.to)).map((c) => c.to);
  if (!sources.length) throw new Settled("nothing", "The change has no source code that tests could check.");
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
  if (only) {
    const wanted = only.filter((mutant) => texts.get(mutant.file)?.split(/\r?\n/)[mutant.line - 1] === mutant.before);
    if (!wanted.length) throw new Settled("inconclusive", "None of these bugs is in the changed files any more.");
    return { sources: [...new Set(wanted.map((mutant) => mutant.file))], texts, all: wanted, diff };
  }
  if (!all.length)
    throw new Settled("nothing", "No changed line has a condition, a result or a call that could be broken.");
  return { sources, texts, all, diff };
}

/** All tests on the code without a bug. They run when the tests next to the change leave a question. */
async function openWhole(run: Run): Promise<Whole> {
  const { options, settings, space, suite, copy, step, notes, limit } = run;
  const { command } = suite;
  await copy.clean();
  step(`Run the tests without any bug: ${command}`);
  let first = await space.shell(copy.at, command);
  // Related tests are found by the imports, so none of them means that no test reaches the change.
  if (run.related && noTestRan(first.output))
    throw new Settled("missed", "No test imports the changed code.", {
      command,
      unloaded: run.sources,
      possible: run.all.length,
    });
  const failures = (result: Exec) =>
    result.exitCode === 0 ? 0 : failingTests(result.output).length || Number.POSITIVE_INFINITY;
  const script =
    first.exitCode === 0 || options.setup || options.command ? undefined : await buildCommand(options.root);
  if (script) {
    // The copy has only what is in Git. A command line tool is often tested on its build.
    step(`Some tests fail without any bug. Try again after ${script}`);
    settings.setup = script;
    const built = await space.prepare(copy.at, true).then(
      () => space.shell(copy.at, command),
      (error: unknown) => {
        if (error instanceof SetupError) return undefined;
        throw error;
      }
    );
    if (built && failures(built) < failures(first)) {
      first = built;
      notes.push(`The tests need a build, so ANVIL ran ${script} in the copy.`);
    } else settings.setup = undefined;
  }
  const problem = unusable(first, addedTests(run.diff), settings.setup !== undefined);
  if (problem) throw new Settled("inconclusive", problem, { command, outputTail: tail(first.output) });
  const failed = failures(first);
  if (failed)
    notes.push(
      `${failed} test${failed === 1 ? " fails" : "s fail"} without any bug and ${failed === 1 ? "was" : "were"} left out.`
    );
  if (!somePassed(first.output))
    notes.push("The output does not say how many tests ran, so check that the command runs them.");
  return wholeSuite(suite, first, Math.min(limit, Math.max(20_000, first.durationMs * 4)));
}

/** Whether the tests also pass with the sources from before the change. */
async function onOldCode(run: Run, ask: () => Promise<Verdict>): Promise<boolean> {
  const { git, base, tree, changes } = run.space;
  const { at } = run.copy;
  run.step("Run the tests on the code from before the change");
  const restore = changes.filter((c) => isSource(c.to) || isSource(c.from));
  for (const change of restore) {
    if (change.status === "A" || change.to !== change.from) await rm(path.join(at, change.to), { force: true });
    if (change.status !== "A") await git(at, ["checkout", "-q", base, "--", `:(literal)${change.from}`]);
  }
  try {
    return (await ask()) === "same";
  } catch (error) {
    if (error instanceof SetupError) return false;
    throw error;
  } finally {
    await git(at, ["read-tree", "-u", "--reset", tree]);
    for (const change of restore) {
      if (change.to !== change.from || change.status === "D") await rm(path.join(at, change.from), { force: true });
      if (change.status !== "D") await git(at, ["checkout", "-q", tree, "--", `:(literal)${change.to}`]);
    }
  }
}

/** More copies for the near tests, when they also pass while they run at the same time and that is faster. */
async function moreCopies(run: Run, near: Near, bugs: number): Promise<Copy[]> {
  const { space, settings, copy, step } = run;
  const wanted = Math.min(run.options.jobs ?? Math.min(4, Math.floor(availableParallelism() / 2)), Math.ceil(bugs / 3));
  if (wanted < 2 || bugs * near.durationMs < 10_000) return [copy];
  step(`Make ${wanted - 1} more ${wanted === 2 ? "copy" : "copies"}, to run ${wanted} at the same time`);
  const copies = [copy];
  await copy.clean();
  for (let n = 2; n <= wanted; n++) {
    const at = await space.copy(`mutate-${n}`, space.tree);
    copies.push(useCopy(space, at, () => settings.setup !== undefined));
    if (settings.setup) await space.prepare(at, true);
  }
  const begin = Date.now();
  const answers = await Promise.all(copies.map(({ at }) => near.ask(at)));
  const useful = Date.now() - begin < near.durationMs * wanted * 0.8;
  return useful && answers.every((answer) => answer === "same") ? copies : [copy];
}

export async function mutateChange(options: MutateOptions): Promise<MutateReport> {
  const started = Date.now();
  const deadline = started + (options.budgetMs ?? 5 * 60_000);
  const step = options.onStep ?? (() => undefined);
  const settings: MutateOptions = { ...options };
  const space = untilDeadline(await openWorkspace(settings), deadline);
  const notes: string[] = [];
  const report = (status: MutateStatus, reason: string, more: Partial<MutateReport> = {}): MutateReport => ({
    schema: "anvil-mutate/v1",
    status,
    base: space.base,
    command: options.command ?? "",
    reason,
    tried: 0,
    caught: 0,
    missed: [],
    unsettled: [],
    timedOut: [],
    unloaded: [],
    possible: 0,
    notes,
    outputTail: "",
    ...(settings.setup ? { setup: settings.setup } : {}),
    ...more,
    durationMs: Date.now() - started,
  });
  try {
    const found = await findMutants(space, options.only);
    const related = options.command
      ? undefined
      : await relatedCommand(path.join(space.top, space.folder), found.sources, space.folder);
    const command = options.command ?? related ?? (await commandFor(options.root));
    if (!command) return report("inconclusive", 'No test command was found. Name it, for example: --test "npm test".');
    step("Copy the project");
    const copy = useCopy(space, await space.copy("mutate", space.tree), () => settings.setup !== undefined);
    try {
      await space.prepare(copy.at);
    } catch (error) {
      if (!(error instanceof SetupError)) throw error;
      return report("inconclusive", "The setup command failed.", { command, outputTail: tail(error.result.output) });
    }
    // The same command from an earlier run is still the one that asks for the related tests.
    const made = related !== undefined || /^npx (?:vitest related --run|jest --findRelatedTests) /.test(command);
    const suite = await openSuite(space, command, made);
    return await tryBugs(
      {
        ...found,
        options,
        settings,
        space,
        suite,
        related: made,
        copy,
        notes,
        limit: options.timeoutMs ?? 10 * 60_000,
        late: () => Date.now() > deadline,
        step,
      },
      report
    );
  } catch (error) {
    if (error instanceof Settled) return report(error.status, error.message, error.more);
    if (error instanceof OutOfTime)
      return report(
        "inconclusive",
        "The time ran out before the first bug was tried. Use --budget <seconds> for more."
      );
    throw error;
  } finally {
    await space.close();
  }
}

async function tryBugs(
  run: Run,
  report: (status: MutateStatus, reason: string, more: Partial<MutateReport>) => MutateReport
): Promise<MutateReport> {
  const { suite, copy, texts, all, step, late, notes } = run;
  const files = [...new Set(all.map((mutant) => mutant.file))];
  let opened: Promise<Whole> | undefined;
  const whole = () => (opened ??= openWhole(run));
  /** Finds out which tests load a file. It is broken for that. */
  const loadedBy = async (file: string): Promise<Answer> => {
    const tests = await whole();
    const answer = await copy.withText(file, brokenOnLoad(texts.get(file)!, file), async (at) => {
      await copy.build();
      return tests.loads(at, file);
    });
    await copy.clean();
    if (answer !== "passed") await tests.settle(copy.at, file);
    return answer;
  };

  step("Run the tests next to the change");
  const near = await nearTests(suite, copy.at, run.sources, run.limit);
  /** Files that the near tests load as they are, not through a build. */
  const seen = new Set<string>();
  const unloaded: string[] = [];
  let outOfTime = false;
  for (const file of files) {
    if (late()) {
      outOfTime = true;
      break;
    }
    if (near) {
      step(`Do the tests next to the change load ${file}?`);
      if ((await copy.withText(file, brokenOnLoad(texts.get(file)!, file), near.ask)) !== "passed") {
        seen.add(file);
        continue;
      }
    }
    await whole();
    step(`Do the tests load ${file}?`);
    if ((await loadedBy(file)) === "passed") unloaded.push(file);
  }

  const extra: Partial<MutateReport> = {};
  // Tests that were written with the change, on the code from before it.
  if (!run.options.only && run.space.changes.some((c) => c.status !== "D" && TEST_FILE.test(c.to))) {
    const tests = near?.complete && seen.size === files.length ? undefined : await whole();
    extra.passesOnOldCode = await onOldCode(run, async () => {
      if (!tests) return near!.ask(copy.at);
      await copy.build();
      return tests.ask(copy.at);
    });
  }

  const loaded = all.filter((mutant) => !unloaded.includes(mutant.file));
  if (!loaded.length)
    return report("missed", "The tests do not load the changed code at all.", {
      command: suite.command,
      unloaded,
      possible: all.length,
      ...extra,
    });

  const order = run.options.only ? loaded : pickMutants(loaded, run.options.max ?? 20);
  const missed: Mutant[] = [];
  const timedOut: Mutant[] = [];
  let caught = 0;
  let invalid = 0;
  const attempt = async (mutant: Mutant, place: Copy, ask: Ask): Promise<Answer> => {
    const text = texts.get(mutant.file)!.split("\n");
    const end = text[mutant.line - 1]!.endsWith("\r") ? "\r" : "";
    text[mutant.line - 1] = mutant.after + end;
    const result = await place.withText(mutant.file, text.join("\n"), ask);
    if (result === "failed") caught++;
    else if (result === "timeout") timedOut.push(mutant);
    else if (result === "invalid") invalid++;
    return result;
  };

  /** Nothing when the time ran out. */
  const inTime = async (work: () => Promise<Answer>): Promise<Answer | undefined> => {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof OutOfTime)) throw error;
      outOfTime = true;
      return undefined;
    }
  };

  /** Bugs that the near tests let through or cannot see. All tests decide about these. */
  const left = near ? order.filter((mutant) => !seen.has(mutant.file)) : order;
  const passed: Mutant[] = [];
  if (near && left.length < order.length) {
    const queue = order.filter((mutant) => seen.has(mutant.file));
    const count = queue.length;
    let done = 0;
    const work = async (place: Copy) => {
      for (let mutant = queue.shift(); mutant; mutant = queue.shift()) {
        if (late()) {
          outOfTime = true;
          return;
        }
        step(`${++done}/${count} ${placeOf(mutant)}`);
        if ((await inTime(() => attempt(mutant!, place, near.ask))) === "passed") passed.push(mutant);
      }
    };
    const results = await Promise.allSettled((await moreCopies(run, near, count)).map(work));
    for (const result of results) if (result.status === "rejected") throw result.reason;
    passed.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    if (passed.length)
      step(
        `The tests next to the change let ${passed.length} through. Ask all tests about ${passed.length === 1 ? "it" : "them"}.`
      );
  }
  const open = [...passed, ...left];
  while (open.length) {
    const mutant = open[0]!;
    const { file } = mutant;
    const result = await inTime(async () => {
      const tests = late() ? undefined : await whole();
      if (!tests || late()) throw new OutOfTime();
      if (tests.unsure(file, open.filter((other) => other.file === file).length)) await loadedBy(file);
      step(`${open.length} left: ${placeOf(mutant)}`);
      return attempt(mutant, copy, async (at) => {
        await copy.build();
        return tests.ask(at, file);
      });
    });
    if (!result) break;
    if (result === "passed") missed.push(mutant);
    open.shift();
  }

  const byPlace = (a: Mutant, b: Mutant) => files.indexOf(a.file) - files.indexOf(b.file) || a.line - b.line;
  missed.sort(byPlace);
  const unsettled = open.filter((mutant) => passed.includes(mutant)).sort(byPlace);
  const tried = caught + missed.length;
  if (invalid) notes.push(`${invalid} of the bugs did not compile and ${invalid === 1 ? "does" : "do"} not count.`);
  if (timedOut.length)
    notes.push(
      `With ${timedOut.length} of the bugs the tests did not finish in time. No test failed, so ${timedOut.length === 1 ? "it does" : "they do"} not count as caught.`
    );
  if (outOfTime)
    notes.push(
      "The time ran out before every bug was tried. Use --budget <seconds> for more, or name a faster test command."
    );
  else if (loaded.length > order.length)
    notes.push(`${loaded.length} bugs were possible and ${order.length} were tried. Use --max <number> for more.`);
  const more = {
    command: suite.command,
    tried,
    caught,
    missed,
    unsettled,
    timedOut: timedOut.sort(byPlace),
    unloaded,
    possible: all.length,
    ...extra,
  };
  if (missed.length) return report("missed", `The tests missed ${missed.length} of ${tried} deliberate bugs.`, more);
  if (unloaded.length) return report("missed", "The tests do not load every changed file.", more);
  if (unsettled.length)
    return report(
      "inconclusive",
      `The tests caught ${caught} deliberate bugs. The time ran out before all tests were asked about ${unsettled.length} more.`,
      more
    );
  if (!tried)
    return report(
      "inconclusive",
      outOfTime
        ? "The time ran out before the first bug was tried."
        : timedOut.length
          ? "No test failed: the tests ran out of time with every bug."
          : "None of the bugs compiled.",
      more
    );
  return report("caught", `The tests caught all ${tried} deliberate bugs.`, more);
}
