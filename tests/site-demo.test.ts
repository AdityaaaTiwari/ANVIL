import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildSiteGateDemo } from "../src/core/site-demo.js";

describe("website gate demo", () => {
  it("shows exactly what the engine reports (regenerate with npm run site:demo)", async () => {
    const published = JSON.parse(await readFile(path.resolve("public", "assets", "gate-demo.json"), "utf8"));
    const fresh = await buildSiteGateDemo();
    expect(published).toEqual(JSON.parse(JSON.stringify(fresh)));
  }, 60_000);
});
