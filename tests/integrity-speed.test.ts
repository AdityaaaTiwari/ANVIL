import { describe, expect, it } from "vitest";
import { withoutLiterals } from "../src/core/integrity/diff.js";

describe("withoutLiterals on very long lines", () => {
  it("stays linear on a generated line with many quotes", () => {
    // Generated and minified files hold lines this long. The old scan re-read the whole prefix at every
    // quote, so this line took well over ten seconds; it now takes a fraction of one.
    const line = `x = ['a', "b", 'it', `.repeat(15_000);
    const start = performance.now();
    const code = withoutLiterals(line);
    expect(performance.now() - start).toBeLessThan(6_000);
    expect(code.startsWith(`x = ['', "", '', x = [`)).toBe(true);
  });

  it("still sees the code right before a quote or slash after a long prefix", () => {
    const pad = "a ".repeat(500);
    expect(withoutLiterals(pad + `os.environ.get("CI")`).endsWith(`environ.get("CI")`)).toBe(true);
    expect(withoutLiterals(pad + `don't stop`).endsWith("don't stop")).toBe(true);
    expect(withoutLiterals(pad + `= f'text'`).endsWith("= f''")).toBe(true);
    expect(withoutLiterals(pad + "return /skip/").endsWith("return //")).toBe(true);
    expect(withoutLiterals(pad + "b / c / d").endsWith("b / c / d")).toBe(true);
    expect(withoutLiterals(" ".repeat(500) + "/skip/.test(x)").trim()).toBe("//.test(x)");
  });
});
