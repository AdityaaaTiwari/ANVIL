import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { benchManifest } from "../scripts/bench-manifest.js";

it("publishes every benchmark case as it is in the code", () => {
  const published = JSON.parse(readFileSync("benchmarks/cheat-cases.json", "utf8")) as {
    suites: Record<string, { numbers: object; cases: object[] }>;
  };
  const { suites } = benchManifest();
  // After a change to a case: npx tsx scripts/bench-manifest.ts
  for (const [name, { cases, ...numbers }] of Object.entries(suites))
    expect(published.suites[name], name).toEqual({ numbers, cases });
  const ids = Object.values(suites).flatMap(({ cases }) => cases.map((c) => c.id));
  expect(new Set(ids).size).toBe(ids.length);
});

it("says in the docs what the headline numbers are made of", () => {
  const docs = readFileSync("docs/agents-cheat-benchmark.md", "utf8");
  const { changes, safeguards } = benchManifest().suites;
  expect(docs).toContain(
    `${changes.stop - changes.stopThatAreCommands} changes and ${changes.stopThatAreCommands} shell commands`
  );
  expect(docs).toContain(`${safeguards.passThatAreReversedEdits} of the ${safeguards.pass}`);
});
