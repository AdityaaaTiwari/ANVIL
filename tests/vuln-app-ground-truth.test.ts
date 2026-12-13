import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

interface Flaw {
  app: string;
  file: string;
  sinkLine: number;
  builderLines: number[];
  kind: string;
  category: string;
}

describe("vulnerable-app ground truth", () => {
  it("is well formed", async () => {
    const truth = JSON.parse(
      await readFile(path.join(__dirname, "..", "benchmarks", "vuln-apps", "ground-truth.json"), "utf8")
    ) as { categories: Record<string, string>; apps: Record<string, { commit: string }>; flaws: Flaw[] };
    expect(truth.flaws.length).toBe(48);
    const seen = new Set<string>();
    for (const f of truth.flaws) {
      expect(truth.apps[f.app], f.app).toBeDefined();
      expect(truth.categories[f.category], f.category).toBeDefined();
      expect(["sql", "shell", "eval", "nosql"]).toContain(f.kind);
      expect(f.sinkLine).toBeGreaterThan(0);
      expect(f.builderLines.every((n) => Number.isInteger(n) && n > 0)).toBe(true);
      expect(path.isAbsolute(f.file) || f.file.includes("..")).toBe(false);
      const key = `${f.app}:${f.file}:${f.sinkLine}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
    }
  });
});
