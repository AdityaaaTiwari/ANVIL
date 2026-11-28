import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MCP_TARGETS } from "../src/core/mcp-sync.js";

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
});
