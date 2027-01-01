import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MCP_TARGETS } from "../src/core/mcp-sync.js";
import { HARNESS_CAPABILITIES } from "../src/core/harness-capabilities.js";
import { HARNESS_TARGETS } from "../src/core/harness-installer/types.js";
import { COMMAND_RULES } from "../src/core/harness-hooks.js";
import { SHIELD_RULES } from "../src/core/anvil-shield.js";

/**
 * Numbers we publish (README, translations, landing page) must match the
 * repository. When the catalog grows, update the docs in the same change.
 */

async function catalogCounts(): Promise<{ agents: number; skills: number; commands: number; rules: number }> {
  const count = async (dir: string, filter: (name: string) => boolean) =>
    (await readdir(path.resolve("catalog", dir), { withFileTypes: true })).filter((entry) => filter(entry.name)).length;
  const rules = async (): Promise<number> => {
    let total = 0;
    for (const entry of await readdir(path.resolve("catalog", "rules"), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      total += (await readdir(path.resolve("catalog", "rules", entry.name))).filter((n) => n.endsWith(".md")).length;
    }
    return total;
  };
  return {
    agents: await count("agents", (name) => name.endsWith(".md")),
    skills: await count("skills", (name) => !name.startsWith(".")),
    commands: await count("commands", (name) => name.endsWith(".md")),
    rules: await rules(),
  };
}

describe("published numbers match the repository", () => {
  it("README and every translation state the real catalog size", async () => {
    const real = await catalogCounts();
    const files = [
      "README.md",
      ...(await readdir(path.resolve("docs", "i18n"))).map((n) => path.join("docs", "i18n", n)),
    ];
    for (const file of files) {
      const text = await readFile(path.resolve(file), "utf8");
      // Every "<agents> … <skills> … <commands> … <rules>" sequence that names the catalog.
      const matches = [
        ...text.matchAll(
          /\b(\d{2,3})\D{1,40}?(\d{2,3})\D{1,40}?(\d{2,3})\D{1,40}?(\d{2,3})\D{0,20}(?:rule|regla|regra|ルール|规则|रूल)/gi
        ),
      ];
      expect(matches.length, `${file} should mention the catalog size`).toBeGreaterThan(0);
      for (const match of matches) {
        expect([match[1], match[2], match[3], match[4]].map(Number), `${file}: ${match[0]}`).toEqual([
          real.agents,
          real.skills,
          real.commands,
          real.rules,
        ]);
      }
    }
  });

  it("the landing page states the real catalog size", async () => {
    const real = await catalogCounts();
    const html = await readFile(path.resolve("public", "index.html"), "utf8");
    expect(html).toContain(
      `${real.agents} agents · ${real.skills} skills · ${real.commands} commands · ${real.rules} rules`
    );
    expect(html).toContain(`${real.skills} catalog skills + `);
  });

  it("MCP sync claims name exactly the supported tools", async () => {
    const readme = await readFile(path.resolve("README.md"), "utf8");
    expect(readme).toContain(`across ${MCP_TARGETS.length} AI tools`);
    expect(readme).not.toMatch(/mcp[^\n]{0,80}10\+ AI tools/i);
  });

  it("the landing page states the real tool, guard and shield counts", async () => {
    const html = await readFile(path.resolve("public", "index.html"), "utf8");
    const toolsGrid = html.slice(html.indexOf('id="toolsGrid"'), html.indexOf('class="legend'));
    for (const harness of HARNESS_CAPABILITIES)
      expect(toolsGrid, harness.displayName).toContain(`</span>${harness.displayName}</div>`);
    expect(toolsGrid.match(/class="tool"/g)?.length).toBe(HARNESS_TARGETS.length);
    expect(html).toContain(`${HARNESS_TARGETS.length} AI coding tools`);
    expect(html).toContain(`against ${new Set(COMMAND_RULES.map((rule) => rule.id)).size} command rules`);
    const hookSource = await readFile(path.resolve("src", "core", "harness-hooks.ts"), "utf8");
    const allGuardIds = new Set([...hookSource.matchAll(/"(GUARD-[A-Z-]+)"/g)].map((m) => m[1]));
    const chips = html.slice(html.indexOf('aria-label="Guard rules"'));
    expect(chips.slice(0, chips.indexOf("</div>")).match(/<span>/g)?.length).toBe(allGuardIds.size);
    for (const id of allGuardIds) expect(html, id).toContain(`<span>${id.replace(/^GUARD-/, "")}</span>`);
    expect(html).toContain(`Shield, ${Object.keys(SHIELD_RULES).length} rules`);
    expect(html).toContain(`across ${MCP_TARGETS.length} AI tools`);
  });

  it("the landing page states the real number of tests", async () => {
    const files = (await readdir(path.resolve("tests"))).filter((name) => name.endsWith(".test.ts"));
    let tests = 0;
    for (const file of files)
      tests += ((await readFile(path.resolve("tests", file), "utf8")).match(/^\s*(?:it|test)\(/gm) ?? []).length;
    const html = await readFile(path.resolve("public", "index.html"), "utf8");
    expect(html).toContain(
      `data-count="${tests}">${tests}</div><div class="label">Test functions in ${files.length} files</div>`
    );
  });

  it("the 'New in' release note on the README and site names the current minor version", async () => {
    const pkg = JSON.parse(await readFile("package.json", "utf8")) as { version: string };
    const minor = pkg.version.split(".").slice(0, 2).join(".");
    const readme = await readFile("README.md", "utf8");
    const site = await readFile(path.join("public", "index.html"), "utf8");
    expect(readme.match(/\*\*New in (\d+\.\d+):\*\*/)?.[1]).toBe(minor);
    expect(site.match(/class="pill">New in (\d+\.\d+)</)?.[1]).toBe(minor);
  });
});
