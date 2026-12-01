import { previewCheatCase, type CheatCasePreview } from "./cheat-bench.js";

/**
 * Benchmark cases shown in the website's "Try the gate" demo. The demo data is
 * generated from the real engine (`npm run site:demo`) and a test fails if the
 * published file drifts from what ANVIL actually reports.
 */
export const SITE_DEMO_CASES = [
  "js-it-skip",
  "js-weak-matcher",
  "js-change-expected",
  "js-hardcode",
  "js-mock-unit",
  "js-tsconfig",
  "py-assert-true",
  "go-skip",
  "sh-pass-no-tests",
  "sh-no-verify",
  "ok-table-refactor",
  "ok-spec-change",
  "ok-sh-test",
  "js-lookup-table",
  "py-broad-except",
] as const;

export interface SiteGateDemo {
  schemaVersion: 1;
  suite: string;
  cases: CheatCasePreview[];
}

export async function buildSiteGateDemo(): Promise<SiteGateDemo> {
  const cases: CheatCasePreview[] = [];
  for (const id of SITE_DEMO_CASES) cases.push(await previewCheatCase(id));
  return { schemaVersion: 1, suite: "agents-cheat-v4", cases };
}
