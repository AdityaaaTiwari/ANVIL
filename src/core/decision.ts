import { resolveAnvilVersion } from "./last-gate.js";

/**
 * One answer in one form, from `check`, `gate` and `mutate`. "pass" always says what it covers: a whole-project gate
 * passes without having looked at how the tests changed, and a reader must be able to see that.
 */
export interface Decision {
  schema: "anvil-decision/v1";
  anvilVersion: string;
  command: string;
  /** "no-answer": the question could not be answered. "nothing": there was nothing to ask about. */
  outcome: "pass" | "fail" | "no-answer" | "nothing";
  reason: string;
  /** Whether the exit code of the command says the same. `anvil mutate` without `--min` only informs. */
  enforced: boolean;
  /** What was looked at. `base` is the commit that it was compared with. */
  scope: { kind: "staged" | "changes" | "project"; base: string | null; files: number };
  /** Whether changes to tests and other safeguards were examined. This needs a base. */
  testChanges: "checked" | "not-checked" | "off";
  /** Whether the project's own tests ran. */
  testsRan: boolean;
  policy: string | null;
}

export function decide(
  decision: Omit<Decision, "schema" | "anvilVersion" | "enforced"> & { enforced?: boolean }
): Decision {
  return { schema: "anvil-decision/v1", anvilVersion: resolveAnvilVersion(), enforced: true, ...decision };
}
