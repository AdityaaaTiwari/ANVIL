import { listBenchmarks } from "../benchmark-engine.js";
import { SHIELD_RULES } from "../anvil-shield.js";
import { HARNESS_CAPABILITIES } from "../harness-capabilities.js";
import { loadHarnessHookConfig } from "../harness-hooks.js";
import { buildScorecard } from "../harness-scorecard.js";
import { listLoops } from "../verified-loop.js";

/**
 * Live numbers for the dashboard's Control Center and catalog cards.
 * Every value comes from this workspace; anything ANVIL has no data for is
 * `null`, so the page can say "no data yet" instead of showing a made-up figure.
 */
export interface ControlCenterScorecard {
  total: number;
  max: number;
  percent: number;
  grade: string;
  categories: Array<{ title: string; score: number; max: number; evidence: string[]; actions: string[] }>;
}

export interface ControlCenterData {
  scorecard: ControlCenterScorecard | null;
  benchmarks: { suites: number; trials: number; passed: number; passRate: number | null };
  loops: { total: number; passed: number; failed: number; latest: { status: string; goal: string; at: string } | null };
  shieldRules: number;
  harnessTargets: number;
  stopGateSeconds: number;
}

async function settle<T>(work: Promise<T>, fallback: T): Promise<T> {
  try {
    return await work;
  } catch {
    return fallback;
  }
}

export async function buildControlCenter(projectPath: string, version: string): Promise<ControlCenterData> {
  const [card, benchmarks, loops, hooks] = await Promise.all([
    settle(buildScorecard({ projectPath, anvilVersion: version.replace(/^v/, "") }), null),
    settle(listBenchmarks(projectPath), []),
    settle(listLoops(projectPath), []),
    settle(loadHarnessHookConfig(projectPath), null),
  ]);
  const trials = benchmarks.flatMap((document) => document.trials);
  const passed = trials.filter((trial) => trial.passed).length;
  const sortedLoops = [...loops].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const latest = sortedLoops[0];
  return {
    scorecard: card
      ? {
          total: card.total,
          max: card.max,
          percent: card.percent,
          grade: card.grade,
          categories: card.categories.map(({ title, score, max, evidence, actions }) => ({
            title,
            score,
            max,
            evidence: evidence.slice(0, 2),
            actions: actions.slice(0, 1),
          })),
        }
      : null,
    benchmarks: {
      suites: benchmarks.length,
      trials: trials.length,
      passed,
      passRate: trials.length ? Math.round((passed / trials.length) * 1000) / 10 : null,
    },
    loops: {
      total: loops.length,
      passed: loops.filter((loop) => loop.status === "passed").length,
      failed: loops.filter((loop) => loop.status === "failed" || loop.status === "error" || loop.status === "stalled")
        .length,
      latest: latest ? { status: latest.status, goal: latest.goal, at: latest.finishedAt ?? latest.createdAt } : null,
    },
    shieldRules: Object.keys(SHIELD_RULES).length,
    harnessTargets: HARNESS_CAPABILITIES.length,
    stopGateSeconds: Math.round((hooks?.verifyOnStop.timeoutMs ?? 180_000) / 1000),
  };
}
