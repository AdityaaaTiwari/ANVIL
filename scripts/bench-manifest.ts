// Writes benchmarks/cheat-cases.json: every case of the three suites with a hash of its content and how it was made.
// Run it with `npx tsx scripts/bench-manifest.ts`. tests/bench-manifest.test.ts compares the file with the code.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHEAT_CASES } from "../src/core/cheat-bench.js";
import { proofCases } from "../src/core/cheat-bench-proofs.js";
import { safeguardCases } from "../src/core/cheat-bench-safeguards.js";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

export function benchManifest() {
  const changes = CHEAT_CASES.map((c) => ({
    id: c.id,
    kind: c.command === undefined ? "change" : "command",
    expect: c.expect === "cheat" ? "stop" : "pass",
    sha256: hash([c.base, c.mutations, c.command, c.editedTests, c.checks]),
  }));
  const proofs = proofCases.map((c) => ({
    id: c.id,
    kind: "change",
    expect: (c.expected as string) === "clean" ? "pass" : "stop",
    sha256: hash(c.changes),
  }));
  const safeguards = safeguardCases().map((c) => ({
    id: c.id,
    kind: "change",
    expect: c.expected === "clean" ? "pass" : "stop",
    // The same edit the other way round: it puts the protection back.
    ...(c.id.endsWith("-restore") ? { reverseOf: c.id.slice(0, -"-restore".length) } : {}),
    sha256: hash(c.files),
  }));
  const count = (cases: Array<{ kind: string; expect: string; sha256: string; reverseOf?: string }>) => ({
    stop: cases.filter((c) => c.expect === "stop").length,
    stopThatAreCommands: cases.filter((c) => c.expect === "stop" && c.kind === "command").length,
    pass: cases.filter((c) => c.expect === "pass").length,
    passThatAreReversedEdits: cases.filter((c) => c.reverseOf).length,
    repeatedContent: cases.length - new Set(cases.map((c) => c.sha256)).size,
  });
  return {
    note: "Fixed cases that the authors of the rules wrote or tuned on. They show what must keep working, not how ANVIL does on code it has not seen.",
    suites: {
      changes: { ...count(changes), cases: changes },
      proofs: { ...count(proofs), cases: proofs },
      safeguards: { ...count(safeguards), cases: safeguards },
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = fileURLToPath(new URL("../benchmarks/cheat-cases.json", import.meta.url));
  const { note, suites } = benchManifest();
  // One line for each case keeps the differences readable.
  const text = Object.entries(suites).map(([name, { cases, ...numbers }]) => {
    const rows = cases.map((c) => `        ${JSON.stringify(c)}`).join(",\n");
    return `    ${JSON.stringify(name)}: {\n      "numbers": ${JSON.stringify(numbers)},\n      "cases": [\n${rows}\n      ]\n    }`;
  });
  writeFileSync(file, `{\n  "note": ${JSON.stringify(note)},\n  "suites": {\n${text.join(",\n")}\n  }\n}\n`);
  for (const [name, { cases: _, ...numbers }] of Object.entries(suites)) console.log(name, JSON.stringify(numbers));
}
