#!/usr/bin/env node
// Checks that the deployed website shows the same version and numbers as public/index.html in this
// checkout, so a stale deployment (old version, old benchmark) is caught instead of being found by
// a reader. Usage: node scripts/check-live-site.mjs <url> [<url> ...] [--retries 10] [--wait 30]
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? Number(args[index + 1]) : fallback;
};
const retries = option("--retries", 10);
const waitSeconds = option("--wait", 30);
const urls = args.filter((arg, i) => /^https?:\/\//.test(arg) && !["--retries", "--wait"].includes(args[i - 1]));
if (urls.length === 0) {
  console.error("Usage: node scripts/check-live-site.mjs <url> [<url> ...] [--retries N] [--wait SECONDS]");
  process.exit(2);
}

/** The facts a reader sees first: version, announcement, every counter on the page, the benchmark line. */
export function siteFacts(html) {
  const facts = {};
  facts.version = /"softwareVersion":"([^"]+)"/.exec(html)?.[1] ?? null;
  facts.announcement = /<span class="pill">([^<]+)<\/span>/.exec(html)?.[1]?.trim() ?? null;
  facts.install = /anvil-engineering-workbench@(\d+\.\d+\.\d+)/.exec(html)?.[1] ?? null;
  // Each counter by position, with its label, so a changed number or label both show up.
  [...html.matchAll(/data-count="(\d+)"[^]*?<div class="label">([^<]+)</g)].forEach((match, index) => {
    facts[`counter ${index + 1}`] = `${match[1]} ${match[2].trim()}`;
  });
  facts.benchmark =
    /(\d+)\s*(?:\/|of)\s*(\d+)\s*(?:test-gaming\s+)?cheats caught/i.exec(html)?.slice(1, 3).join("/") ?? null;
  return facts;
}

const expected = siteFacts(readFileSync(new URL("../public/index.html", import.meta.url), "utf8"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function check(url) {
  let last = [];
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, { headers: { "cache-control": "no-cache" } });
      const actual = siteFacts(await response.text());
      last = Object.keys(expected)
        .filter((key) => expected[key] !== actual[key])
        .map((key) => `${key}: live "${actual[key]}", expected "${expected[key]}"`);
      if (response.ok && last.length === 0) return [];
      if (!response.ok) last = [`HTTP ${response.status}`];
    } catch (error) {
      last = [error instanceof Error ? error.message : String(error)];
    }
    if (attempt < retries) await sleep(waitSeconds * 1000);
  }
  return last;
}

let failed = false;
for (const url of urls) {
  const problems = await check(url);
  if (problems.length) {
    failed = true;
    console.log(`STALE ${url}`);
    for (const problem of problems) console.log(`  ${problem}`);
  } else {
    console.log(`OK    ${url} (version ${expected.version})`);
  }
}
process.exit(failed ? 1 : 0);
