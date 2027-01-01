#!/usr/bin/env node
// Times `anvil check`, `check --staged`, `gate` and `mutate` on a generated repository with one changed file.
// Usage: npm run build && node scripts/measure-large-repo.mjs [--files 5000,50000] [--runs 5]
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const option = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? fallback : process.argv[at + 1];
};
const sizes = option("--files", "5000,50000").split(",").map(Number);
const runs = Number(option("--runs", "5"));
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const COMMANDS = {
  check: ["check"],
  "check --staged": ["check", "--staged"],
  "gate (whole project)": ["gate", "."],
  "mutate (2 cores or more)": ["mutate", "--test", "node --test price.test.js"],
};

console.log(`Node ${process.version}, ${os.platform()}, ${os.availableParallelism()} cores, ${runs} runs\n`);
console.log(
  "| Files | Command | First run | Median | Slowest | Peak memory |\n| ---: | --- | ---: | ---: | ---: | ---: |"
);
for (const size of sizes) {
  const root = mkdtempSync(path.join(os.tmpdir(), "anvil-large-"));
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: root });
  for (let i = 0; i < size; i++) {
    if (i % 100 === 0) mkdirSync(path.join(root, "src", `m${i / 100}`), { recursive: true });
    const text = `export const f${i} = (n) => {\n  if (n > ${i}) return n - ${i};\n  return n + ${i};\n};\n`;
    writeFileSync(path.join(root, "src", `m${Math.floor(i / 100)}`, `f${i}.js`), text);
  }
  writeFileSync(path.join(root, "package.json"), '{"type":"module","scripts":{"test":"node --test price.test.js"}}\n');
  writeFileSync(path.join(root, "price.js"), "export const price = (n) => n + 2;\n");
  writeFileSync(
    path.join(root, "price.test.js"),
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { price } from "./price.js";\ntest("fee", () => { assert.equal(price(5), 7); assert.equal(price(200, true), 201); });\n'
  );
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "base");
  git("switch", "-qc", "work");
  writeFileSync(
    path.join(root, "price.js"),
    "export const price = (n, member = false) => {\n  if (member && n >= 100) return n + 1;\n  return n + 2;\n};\n"
  );
  git("add", "-A");
  for (const [name, args] of Object.entries(COMMANDS)) {
    const times = [];
    let memory = 0;
    for (let run = 0; run < runs; run++) {
      const began = performance.now();
      const probe = `process.on("exit",()=>process.stderr.write("\\nRSS "+process.resourceUsage().maxRSS+"\\n"))`;
      const hook = `data:text/javascript,${encodeURIComponent(probe)}`;
      const { stderr } = spawnSync(process.execPath, ["--import", hook, cli, ...args], { cwd: root, encoding: "utf8" });
      times.push(performance.now() - began);
      memory = Math.max(memory, ...[...stderr.matchAll(/^RSS (\d+)$/gm)].map((m) => Number(m[1]) / 1024));
    }
    const sorted = [...times].sort((a, b) => a - b);
    const s = (ms) => `${(ms / 1000).toFixed(1)} s`;
    console.log(
      `| ${size.toLocaleString("en")} | ${name} | ${s(times[0])} | ${s(sorted[runs >> 1])} | ${s(sorted.at(-1))} | ${Math.round(memory)} MB |`
    );
  }
  rmSync(root, { recursive: true, force: true });
}
