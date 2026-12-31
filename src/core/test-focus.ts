import { readFile } from "node:fs/promises";
import path from "node:path";
import { ANSI } from "./prove-workspace.js";

/**
 * Runs a part of a test suite. `anvil mutate` uses this to ask the tests next to a change first: when one of them
 * notices a bug, the other tests do not have to run. A part is only used after it passed on code without a bug.
 */
export interface TestStep {
  runner: Runner;
  /** The words that start the runner, with the options of the project and without the files it names. */
  words: string[];
  /** The command is this step alone: no build, type check or lint around it. */
  alone: boolean;
}

type Runner = "vitest" | "jest" | "mocha" | "ava" | "node" | "bun" | "pytest" | "go" | "rspec";

const PLAIN = /^[\w@%+=:,./-]+$/;
/** Options that are followed by a value. A wrong guess is harmless: the part then fails without a bug and is not used. */
const WITH_VALUE =
  /^(?:-[rcRnmkpWtog]|--(?:require|config|project|environment|timeout|reporter|ui|import|loader|experimental-loader|workspace|root|rootDir|dir|maxWorkers|pool|testTimeout|ignore|deselect|grep|fgrep|extension|tsconfig|rootdir|confcutdir|dist|maxfail|tags|format|package|env-file|test-concurrency|test-name-pattern))$/;
/** Slow or not about the tests' answer. */
const LEFT_OUT = /^(?:--(?:watch|watchAll|coverage|typecheck|cov|cov-[\w-]+|collect-coverage)(?:[=.].*)?|-x|-w|-u)$/;
const BAIL: Partial<Record<Runner, string>> = {
  vitest: "--bail=1",
  jest: "--bail",
  mocha: "--bail",
  ava: "--fail-fast",
  bun: "--bail",
  pytest: "-x",
  go: "-failfast",
  rspec: "--fail-fast",
};

function split(line: string): string[] {
  return [...line.matchAll(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)].map(([word]) => word.replace(/["']/g, ""));
}

/** `npm test`, `pnpm run test:unit` and `yarn vitest` lead to a script or a program. */
function expand(line: string, scripts: Record<string, string>, depth = 0): string[] {
  return line
    .split(/\s*&&\s*/)
    .filter(Boolean)
    .flatMap((part) => {
      const called = /^(?:npm|pnpm|yarn|bun)\s+(?:(?:run|run-script)\s+)?([\w:.-]+)(?:\s+--)?(\s+.*)?$/.exec(part);
      const script = called && !/^bun\s+test\b/.test(part) ? scripts[called[1]!] : undefined;
      return script && depth < 4 ? expand(script + (called![2] ?? ""), scripts, depth + 1) : [part];
    });
}

function runnerOf(words: string[]): { runner: Runner; start: string[]; rest: string[] } | undefined {
  let at = 0;
  // A coverage tool or a variable in front does not change what the tests answer.
  while (
    /^(?:npx|pnpm|yarn|bunx|exec|dlx|cross-env|c8|nyc|--no-install|--yes|--silent|[A-Z_][A-Z0-9_]*=\S*)$/.test(
      words[at] ?? ""
    )
  )
    at++;
  const variables = words.slice(0, at).filter((word) => /^[A-Z_][A-Z0-9_]*=/.test(word));
  if (variables.length) return undefined;
  const name = words[at];
  const rest = words.slice(at + 1);
  if (name === "vitest")
    return { runner: name, start: ["npx", "vitest", "run"], rest: rest.filter((w) => !/^(?:--)?run$/.test(w)) };
  if (name === "jest" || name === "mocha" || name === "ava") return { runner: name, start: ["npx", name], rest };
  if (name === "bun" && rest[0] === "test") return { runner: "bun", start: ["bun", "test"], rest: rest.slice(1) };
  if ((name === "node" || name === "tsx") && rest.includes("--test"))
    return { runner: "node", start: name === "node" ? ["node"] : ["npx", "tsx"], rest };
  if (name === "go" && rest[0] === "test") return { runner: "go", start: ["go", "test"], rest: rest.slice(1) };
  const program = words.findIndex((word) => /(?:^|\/)(?:pytest|py\.test|rspec)$/.test(word));
  if (program < 0 || program > 5) return undefined;
  return {
    runner: words[program]!.endsWith("rspec") ? "rspec" : "pytest",
    start: words.slice(0, program + 1),
    rest: words.slice(program + 1),
  };
}

/** The step of a test command that runs the tests, or nothing when ANVIL does not know the runner. */
export async function testStep(root: string, command: string): Promise<TestStep | undefined> {
  const scripts = await readFile(path.join(root, "package.json"), "utf8").then(
    (text) => (JSON.parse(text) as { scripts?: Record<string, string> }).scripts ?? {},
    () => ({})
  );
  const parts = expand(command, scripts);
  if (parts.some((part) => /[|;<>`$()]/.test(part.replace(/"[^"]*"|'[^']*'/g, "")))) return undefined;
  const steps = parts.flatMap((part) => runnerOf(split(part)) ?? []);
  // Two runners: neither one speaks for the whole command.
  if (steps.length !== 1) return undefined;
  const { runner, start, rest } = steps[0]!;
  if (runner === "vitest" && rest[0] === "related") return undefined;
  const words = [...start];
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!;
    // Files and folders that the project names make place for the ones that are asked for.
    if (LEFT_OUT.test(word) || !word.startsWith("-")) continue;
    words.push(word);
    if (WITH_VALUE.test(word) && rest[i + 1] !== undefined) words.push(rest[++i]!);
  }
  if (words.some((word) => /["%!^]/.test(word))) return undefined;
  return { runner, words, alone: parts.length === 1 };
}

const quoted = (word: string) => (PLAIN.test(word) ? word : `"${word}"`);

/** The command that runs only these files. Nothing when it would be too long for a Windows shell. */
export function onlyFiles(step: TestStep, files: string[], bail: boolean): string | undefined {
  const known = files.filter((file) => PLAIN.test(file) && !file.startsWith("-"));
  if (!known.length || known.length < files.length) return undefined;
  const targets = step.runner === "go" ? [...new Set(known.map((file) => "./" + path.posix.dirname(file)))] : known;
  const line = [
    ...step.words.map(quoted),
    ...(bail && BAIL[step.runner] ? [BAIL[step.runner]!] : []),
    ...(step.runner === "jest" ? ["--runTestsByPath"] : []),
    ...targets,
  ].join(" ");
  return line.length < 7000 ? line : undefined;
}

/** The same command, but the runner stops at the first failure, or goes on past a test file that does not load. */
export function withOption(command: string, step: TestStep, wanted: "stop" | "go on"): string {
  if (!step.alone) return command;
  const option =
    wanted === "stop"
      ? BAIL[step.runner]
      : step.runner === "pytest"
        ? "--continue-on-collection-errors --tb=no"
        : undefined;
  if (!option) return command;
  return `${command}${/^npm\s/.test(command) && !/\s--\s/.test(command) ? " --" : ""} ${option}`;
}

/** Runners that name every test file with a failure, also one that does not load. */
const NAMES_FILES = new Set<Runner>(["vitest", "jest", "pytest", "node"]);

export const namesFiles = (step: TestStep) => NAMES_FILES.has(step.runner);

/** A file that this runner can be given, not a helper in the folder of the tests. */
export function isTestScript(step: TestStep, file: string): boolean {
  const name = path.posix.basename(file);
  switch (step.runner) {
    case "pytest":
      return /^test_.*\.py$|_test\.py$/.test(name);
    case "go":
      return name.endsWith("_test.go");
    case "rspec":
      return name.endsWith("_spec.rb");
    case "mocha":
    case "ava":
    case "node":
      return (
        /\.[cm]?[jt]sx?$/.test(name) &&
        !/\.d\.ts$/.test(name) &&
        !/(?:^|\/)(?:helpers?|support|fixtures?|utils)\//.test(file)
      );
    default:
      return /[._](?:test|spec)\.[cm]?[jt]sx?$/.test(name);
  }
}

/** The test files with a failure in a run that did not stop early. Nothing when the output does not tell. */
export function failedFiles(step: TestStep, output: string, tests: Set<string>): string[] | undefined {
  // `run` keeps the end of a long output, so names may be missing.
  if (!NAMES_FILES.has(step.runner) || output.length > 120_000) return undefined;
  const found = new Set<string>();
  for (const raw of output.replace(ANSI, "").split(/\r?\n/)) {
    const line = raw.trim().replace(/\\/g, "/");
    const name =
      /^(?:FAILED|ERROR) (\S+?\.py)\b/.exec(line)?.[1] ??
      /^FAIL\s+(?:\|[^|]*\|\s+)?(\S+)/.exec(line)?.[1] ??
      /^test at (.+?):\d+:\d+$/.exec(line)?.[1];
    if (!name) continue;
    if (!tests.has(name)) return undefined;
    found.add(name);
  }
  return found.size ? [...found] : undefined;
}

/** Tests that belong to a source file by their name: `src/url.ts` and `test/url.test.ts`, `test_url.py`, `UrlSpec`. */
export function testsNamedLike(sources: string[], tests: string[]): string[] {
  const plain = (file: string) =>
    path.posix
      .basename(file)
      .replace(/\.[^.]+$/, "")
      .replace(/(?:^|[._-])(?:tests?|spec)(?=$|[._-])/gi, "")
      .replace(/(?:Tests?|Spec)$/, "")
      .replace(/[^a-z0-9]/gi, "")
      .toLowerCase();
  const wanted = new Set(
    sources.map((file) =>
      /^(?:index|main|mod|lib|__init__)\.\w+$/.test(path.posix.basename(file))
        ? plain(path.posix.dirname(file))
        : plain(file)
    )
  );
  wanted.delete("");
  return tests.filter((file) => wanted.has(plain(file)));
}
