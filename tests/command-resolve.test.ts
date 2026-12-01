import { describe, expect, it } from "vitest";
import { npmShimTarget, quoteForCmd, resolveCommand } from "../src/core/command-resolve.js";

// What npm's cmd-shim writes for a globally installed CLI on Windows.
const NPM_SHIM = `@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0

IF EXIST "%dp0%\\node.exe" (
  SET "_prog=%dp0%\\node.exe"
) ELSE (
  SET "_prog=node"
  SET PATHEXT=%PATHEXT:;.JS;=;%
)

endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*
`;

const NPM_DIR = "C:\\Users\\a\\AppData\\Roaming\\npm";
const CLI = `${NPM_DIR}\\node_modules\\@anthropic-ai\\claude-code\\cli.js`;

function windows(files: Record<string, string>) {
  return {
    platform: "win32" as const,
    PATH: `C:\\Windows\\system32;${NPM_DIR};C:\\tools`,
    PATHEXT: ".COM;.EXE;.BAT;.CMD",
    exists: (file: string) => file in files,
    read: (file: string) => files[file] ?? "",
    nodePath: "C:\\node\\node.exe",
  };
}

describe("resolveCommand", () => {
  it("leaves commands alone outside Windows", () => {
    expect(resolveCommand("claude", ["-p", "hi"], { platform: "linux" })).toEqual({
      command: "claude",
      args: ["-p", "hi"],
    });
  });

  it("runs the script behind an npm .cmd wrapper with Node, keeping a multi-line prompt intact", () => {
    const prompt = 'Fix it.\n\nThe check is: `node --test "tests/*.test.mjs"`';
    const env = windows({ [`${NPM_DIR}\\claude.cmd`]: NPM_SHIM, [CLI]: "" });
    expect(npmShimTarget(`${NPM_DIR}\\claude.cmd`, NPM_SHIM)).toBe(CLI);
    expect(resolveCommand("claude", ["-p", prompt], env)).toEqual({
      command: "C:\\node\\node.exe",
      args: [CLI, "-p", prompt],
    });
  });

  it("prefers a real executable found earlier on PATH", () => {
    const env = windows({ "C:\\Windows\\system32\\claude.exe": "", [`${NPM_DIR}\\claude.cmd`]: NPM_SHIM, [CLI]: "" });
    expect(resolveCommand("claude", ["-p", "x"], env)).toEqual({
      command: "C:\\Windows\\system32\\claude.exe",
      args: ["-p", "x"],
    });
  });

  it("falls back to cmd.exe with quoted arguments for other .cmd files, and leaves unknown commands to fail", () => {
    const env = windows({ "C:\\tools\\agent.cmd": "@echo off\r\nsome-binary.exe %*\r\n" });
    const resolved = resolveCommand("agent", ['say "hi" & exit'], env);
    expect(resolved.shell).toBe(true);
    expect(resolved.command).toBe('"C:\\tools\\agent.cmd"');
    expect(resolved.args).toEqual([quoteForCmd('say "hi" & exit')]);
    expect(quoteForCmd('a "b" & c')).toBe('^"a \\^"b\\^" ^& c^"');
    expect(resolveCommand("nope", [], env)).toEqual({ command: "nope", args: [] });
  });
});
