import path from "node:path";
import { TEST_FILE } from "./integrity/patterns.js";
import { compareRuns, noTestRan } from "./prove.js";
import { posix, type Workspace } from "./prove-workspace.js";
import {
  failedFiles,
  isTestScript,
  namesFiles,
  onlyFiles,
  testsNamedLike,
  testStep,
  withOption,
  type TestStep,
} from "./test-focus.js";
import type { Ask, Verdict } from "./mutate-copy.js";
import type { Exec } from "./verified-loop.js";

export interface Suite {
  space: Workspace;
  command: string;
  step: TestStep | undefined;
  /** Test files, from the folder that the command runs in. */
  tests: string[];
}

const MOST_NEAR = 20;

export async function openSuite(space: Workspace, command: string, made: boolean): Promise<Suite> {
  const listed = (await space.git(space.top, ["ls-tree", "-r", "--name-only", "-z", space.tree])).split("\0");
  const tests = listed.filter((file) => TEST_FILE.test(file)).map((file) => inFolder(space, file));
  return {
    space,
    command,
    step: await testStep(path.join(space.top, space.folder), made ? "npm test" : command),
    tests: tests.filter((file) => !file.startsWith("../")),
  };
}

const inFolder = (space: Workspace, file: string) => posix(path.relative(space.folder, file));

/** These files alone, when they work alone in this clean copy. `strict` wants all of them to pass. */
async function part(suite: Suite, at: string, files: string[], limit: number, strict: boolean) {
  const { step, space } = suite;
  const line = step && onlyFiles(step, files, strict);
  if (!line) return undefined;
  const clean = await space.shell(at, line, limit);
  const compare = compareRuns(clean);
  if (!compare || noTestRan(clean.output) || (strict && clean.exitCode !== 0)) return undefined;
  const own = Math.min(limit, Math.max(10_000, clean.durationMs * 3 + 5000));
  const ask: Ask = async (where) => {
    const result = await space.shell(where, line, own);
    return compare(result) === "same" ? "same" : result;
  };
  return { ask, durationMs: clean.durationMs };
}

export interface Near {
  ask: Ask;
  /** All tests that the change adds or edits are among them. */
  complete: boolean;
  durationMs: number;
}

/** The tests of the change and the ones named like its files. Most bugs are noticed here, without the other tests. */
export async function nearTests(suite: Suite, at: string, sources: string[], limit: number): Promise<Near | undefined> {
  const { step, space, tests } = suite;
  if (!step) return undefined;
  const runs = (file: string) => tests.includes(file) && isTestScript(step, file);
  const own = space.changes
    .filter((c) => c.status !== "D")
    .map((c) => inFolder(space, c.to))
    .filter(runs);
  const alike = testsNamedLike(
    sources.map((file) => inFolder(space, file)),
    tests
  ).filter(runs);
  const files = [...new Set([...own, ...alike])];
  if (!files.length || files.length >= tests.length) return undefined;
  const found = await part(suite, at, files.slice(0, MOST_NEAR), limit, true);
  return found && { ...found, complete: own.length > 0 && own.length <= MOST_NEAR };
}

export interface Whole {
  /** Call it while the file stops on load. Notes which tests load the file. */
  loads: (at: string, file: string) => Promise<Verdict>;
  /** Makes the tests that load this file run alone from now on, when that is shorter. The copy has to be clean. */
  settle: (at: string, file: string) => Promise<void>;
  /** Whether finding the tests that load this file is worth one run of all tests. */
  unsure: (file: string, waiting: number) => boolean;
  ask: (at: string, file?: string) => Promise<Verdict>;
}

/** All tests, or for one file all tests that load it. */
export function wholeSuite(suite: Suite, clean: Exec, limit: number): Whole {
  const { step, space, command, tests } = suite;
  const compare = compareRuns(clean)!;
  // With failures from before, the first failure is not news.
  const green = clean.exitCode === 0;
  const known = new Set(tests);
  const reached = new Map<string, string[]>();
  const decides = new Map<string, Ask>();
  const run = async (at: string, wanted: "stop" | "go on"): Promise<Verdict> => {
    const line = step && (green || wanted === "go on") ? withOption(command, step, wanted) : command;
    const result = await space.shell(at, line, limit);
    return compare(result) === "same" ? "same" : result;
  };
  const tells = step?.alone === true && namesFiles(step);
  return {
    loads: async (at, file) => {
      const result = await run(at, "go on");
      const files = tells && result !== "same" && !result.timedOut && failedFiles(step, result.output, known);
      reached.set(file, files && files.length * 2 <= tests.length ? files : []);
      return result;
    },
    settle: async (at, file) => {
      const files = reached.get(file);
      if (!files?.length || decides.has(file)) return;
      const found = await part(suite, at, files, limit, green);
      if (found) decides.set(file, found.ask);
    },
    unsure: (file, waiting) => tells && !reached.has(file) && waiting > 1 && clean.durationMs > 3000,
    ask: (at, file) => (file && decides.get(file)?.(at)) || run(at, "stop"),
  };
}
