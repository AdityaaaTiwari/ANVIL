import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runInstall } from "../src/commands/install.js";
import { detectJsonFormat, formatJson } from "../src/core/harness-hooks.js";
import { safeRm } from "./test-helpers.js";

const dirs: string[] = [];

afterEach(async () => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(dirs.splice(0).map((dir) => safeRm(dir)));
});

async function quiet(command: "install" | "uninstall", args: string[]): Promise<void> {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = (() => true) as typeof process.stdout.write;
  try {
    await runInstall(command, args);
  } finally {
    process.stdout.write = write;
  }
}

const USER_FILES: Record<string, string> = {
  // 4-space indent with Windows line endings
  ".claude/settings.json":
    '{\r\n    "model": "opus",\r\n    "permissions": {\r\n        "allow": [\r\n            "Bash(npm test)"\r\n        ]\r\n    },\r\n    "env": {\r\n        "FOO": "bar"\r\n    }\r\n}\r\n',
  // tabs, no final newline
  ".gemini/settings.json": '{\n\t"theme": "dark",\n\t"general": {\n\t\t"vimMode": true\n\t}\n}',
  // one compact line with the user's own hook
  ".cursor/hooks.json": '{"version":1,"hooks":{"afterFileEdit":[{"command":"./mine.sh"}]}}\n',
};

describe("uninstall leaves the user's settings files byte-identical", () => {
  it("restores indent, line endings and final newline after install --hooks + uninstall", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "anvil-bytes-"));
    dirs.push(root);
    const home = path.join(root, "home");
    const project = path.join(root, "project");
    await mkdir(home, { recursive: true });
    await mkdir(path.join(project, ".git"), { recursive: true });
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    for (const [file, text] of Object.entries(USER_FILES)) {
      await mkdir(path.dirname(path.join(project, file)), { recursive: true });
      await writeFile(path.join(project, file), text);
    }

    await quiet("install", [project, "--hooks"]);
    const installed = await readFile(path.join(project, ".claude/settings.json"), "utf8");
    expect(installed).toContain("hook pre-tool");
    expect(installed).toContain('\r\n    "model": "opus"');
    expect(await readFile(path.join(project, ".gemini/settings.json"), "utf8")).toContain('\n\t"theme": "dark"');

    await quiet("uninstall", [project]);
    for (const [file, text] of Object.entries(USER_FILES)) {
      expect(await readFile(path.join(project, file), "utf8"), file).toBe(text);
    }
  });

  it("formatJson(detectJsonFormat) round-trips common layouts", () => {
    for (const text of Object.values(USER_FILES)) {
      expect(formatJson(JSON.parse(text), detectJsonFormat(text))).toBe(text);
    }
    expect(formatJson({ a: 1 })).toBe('{\n  "a": 1\n}\n');
  });
});
