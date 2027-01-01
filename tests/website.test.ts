import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const home = readFileSync("public/index.html", "utf8");
const app = "https://anvil-virid-sigma.vercel.app/app/";

describe("the website", () => {
  it("links to the Control Center on the host that can run it", () => {
    expect(home).toContain(`href="${app}"`);
    expect(home).not.toContain('href="app/"');
    // GitHub Pages serves this page in its place.
    const redirect = readFileSync("scripts/control-center-redirect.html", "utf8");
    expect(redirect).toContain(`content="0; url=${app}"`);
    expect(redirect).not.toMatch(/(?:src|href)="\//);
    expect(readFileSync(".github/workflows/pages.yml", "utf8")).toContain(
      "cp scripts/control-center-redirect.html public/app/index.html"
    );
  });

  it("names a number of test cases that a run can confirm", async () => {
    const { countProblem } = (await import("../scripts/check-test-count.mjs" as string)) as {
      countProblem: (claimed: number, ran: number) => string | undefined;
    };
    expect(home).toMatch(/id="testCases">[\d,]+</);
    expect(countProblem(3100, 3138)).toBeUndefined();
    expect(countProblem(3200, 3138)).toContain("3200+");
    expect(countProblem(1700, 3138)).toContain("Update");
    expect(countProblem(Number.NaN, 3138)).toContain("does not name");
  });

  it("keeps small text readable and wide code reachable with the keyboard", () => {
    const channel = (hex: string, at: number) => {
      const value = parseInt(hex.slice(at, at + 2), 16) / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    const light = (hex: string) => 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
    const color = (name: string) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(home)![1]!;
    for (const background of ["bg", "bg-2", "surface", "surface-2"])
      for (const text of ["faint", "muted"]) {
        const ratio = (light(color(text)) + 0.05) / (light(color(background)) + 0.05);
        expect(ratio, `${text} on ${background}`).toBeGreaterThan(4.5);
      }
    for (const id of ["heroCmd", "caseDiff", "s1", "s2", "s3", "s4"])
      expect(home, id).toMatch(new RegExp(`id="${id}"[^>]*tabindex="0"`));
  });
});
