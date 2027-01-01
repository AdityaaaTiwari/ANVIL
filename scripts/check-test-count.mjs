#!/usr/bin/env node
// Compares "3,100+ cases" on the website with a real run, so the number cannot become wrong unnoticed.
// Usage: node scripts/check-test-count.mjs <file written by vitest --reporter=json>
import { readFileSync } from "node:fs";

/** The page rounds down. It may not claim more than ran, and may not fall far behind. */
export function countProblem(claimed, ran) {
  if (!Number.isInteger(claimed) || claimed < 1) return "The page does not name a number of cases (id testCases).";
  if (claimed > ran) return `The page says ${claimed}+ cases, and ${ran} passed in this run.`;
  if (ran - claimed >= 300) return `The page says ${claimed}+ cases, and ${ran} passed. Update public/index.html.`;
  return undefined;
}

if (process.argv[1]?.endsWith("check-test-count.mjs")) {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const claimed = Number(/id="testCases">([\d,]+)</.exec(html)?.[1]?.replaceAll(",", ""));
  const ran = JSON.parse(readFileSync(process.argv[2], "utf8")).numPassedTests;
  const problem = countProblem(claimed, ran);
  console.log(problem ?? `${ran} cases passed, and the page says ${claimed}+.`);
  if (problem) process.exit(1);
}
