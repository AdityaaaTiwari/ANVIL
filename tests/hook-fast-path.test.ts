import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readStdin as reExported } from "../src/commands/agent-stop-hook.js";
import { readStdin } from "../src/commands/stdin.js";

// The Guard hook runs before every agent tool call, so its start-up time is paid on every command.
// These checks keep the heavy modules (the gate engine, the full command registry) off that path.
const src = (file: string) => readFileSync(path.join(__dirname, "..", "src", file), "utf8");
const staticImports = (text: string) => [...text.matchAll(/^import\s[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[1]);

describe("hook start-up path", () => {
  it("cli.ts does not statically import the command registry", () => {
    expect(staticImports(src("cli.ts"))).not.toContain("./commands/index.js");
  });

  it("the command registry imports each command only when it runs", () => {
    expect(staticImports(src("commands/index.ts"))).toEqual([]);
  });

  it("commands/hook.ts loads the stop gate only on demand", () => {
    const imports = staticImports(src("commands/hook.ts"));
    expect(imports).not.toContain("./agent-stop-hook.js");
    expect(src("commands/hook.ts")).toContain('await import("./agent-stop-hook.js")');
  });

  it("stdin reader stays importable from its old module", () => {
    expect(reExported).toBe(readStdin);
  });
});
