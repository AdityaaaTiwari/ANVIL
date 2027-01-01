import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { ensureLogDirectory } from "./session-dir.js";

/** How often a hook could not do its check. The text of an error can quote a command, so it is not kept. */
export interface HookFailures {
  count: number;
  /** Failures after which the agent was still allowed to finish. */
  allowed: number;
  last: { at: string; event: string; error: string; allowed: boolean };
}

const fileIn = (root: string) => path.join(root, ".anvil", "session", "hook-failures.json");

export async function readHookFailures(root: string): Promise<HookFailures | undefined> {
  try {
    const data = JSON.parse(await readFile(fileIn(root), "utf8")) as Partial<HookFailures> | null;
    const sound =
      Number.isInteger(data?.count) && Number.isInteger(data?.allowed) && typeof data?.last?.at === "string";
    return sound ? (data as HookFailures) : undefined;
  } catch {
    return undefined;
  }
}

/** Never throws: a hook that already failed must not fail again because of its own record. */
export async function noteHookFailure(root: string, event: string, error: unknown, allowed: boolean): Promise<void> {
  const file = fileIn(root);
  const temporary = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    const before = await readHookFailures(root);
    await ensureLogDirectory(path.dirname(file));
    const failures: HookFailures = {
      count: (before?.count ?? 0) + 1,
      allowed: (before?.allowed ?? 0) + (allowed ? 1 : 0),
      last: {
        at: new Date().toISOString(),
        event,
        error: (error as NodeJS.ErrnoException)?.code ?? (error instanceof Error ? error.name : "Error"),
        allowed,
      },
    };
    await writeFile(temporary, JSON.stringify(failures, null, 2) + "\n", { flag: "wx" });
    await rename(temporary, file);
  } catch {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}
