import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { SetupError, type Workspace } from "./prove-workspace.js";
import type { Exec } from "./verified-loop.js";

/** What the tests say about the code as it is in a copy now. "same" means that they notice nothing. */
export type Verdict = Exec | "same";
/** Asks tests in the copy at this path. */
export type Ask = (at: string) => Promise<Verdict>;
/** "timeout": the tests did not finish. That can be an endless loop or a slow computer, and no test said no. */
export type Answer = "passed" | "failed" | "invalid" | "timeout";

/** The bug made code that cannot be built, so a failing run says nothing about the tests. */
const NOT_VALID =
  /^\s*(?:\w*Error: )?(?:SyntaxError|IndentationError|TabError)\b|\berror TS\d+:|\bTransform failed\b|\bParse error\b|\[build failed\]|\[setup failed\]|\bCOMPILATION ERROR\b|\bCompilation failed\b|\bcould not compile\b|\berror(?:\[E\d+\])?: .*\n\s*-->|\berror CS\d+:|\bBuild FAILED\b|\bcompileKotlin FAILED\b|\bcompileJava FAILED\b|^e: |\bdeclared and not used\b|\bimported and not used\b/m;

/** The time for the whole run is over, and the command that ran was stopped. That says nothing about the tests. */
export class OutOfTime extends Error {}

/** Stops every command at the end of the time, plus a minute for one that is nearly done. */
export function untilDeadline(space: Workspace, deadline: number, graceMs = 60_000): Workspace {
  return {
    ...space,
    shell: async (at, line, limitMs = 10 * 60_000) => {
      const left = deadline + graceMs - Date.now();
      if (left <= 0) throw new OutOfTime();
      const result = await space.shell(at, line, Math.min(limitMs, left));
      if (result.timedOut && left < limitMs) throw new OutOfTime();
      return result;
    },
  };
}

/** One temporary copy, in which one file at a time gets a bug. */
export interface Copy {
  at: string;
  /** Builds the copy as it is now, when the project has a build. */
  build: () => Promise<void>;
  /** Builds again when the last build was made from code with a bug. */
  clean: () => Promise<void>;
  /** Asks the tests about other text in one file, and puts the file back. */
  withText: (file: string, text: string, ask: Ask) => Promise<Answer>;
}

export function useCopy(space: Workspace, at: string, hasBuild: () => boolean): Copy {
  let stale = false;
  const clean = async () => {
    if (stale) await space.prepare(at, true);
    stale = false;
  };
  return {
    at,
    clean,
    build: async () => {
      if (!hasBuild()) return;
      stale = true;
      await space.prepare(at, true);
    },
    withText: async (file, text, ask) => {
      await clean();
      const target = path.join(at, file);
      const original = await readFile(target);
      try {
        await writeFile(target, text);
        const result = await ask(at);
        if (result === "same") return "passed";
        if (result.timedOut) return "timeout";
        return NOT_VALID.test(result.output) ? "invalid" : "failed";
      } catch (error) {
        if (error instanceof SetupError) return "invalid";
        throw error;
      } finally {
        await writeFile(target, original);
      }
    },
  };
}
