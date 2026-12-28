import { existsSync } from "node:fs";
import path from "node:path";

/** The standard Git for Windows cmd launcher runs a second executable.
 * Respect custom Git installations and PATH order, including a missing Git.
 * Only use the sibling binary in a standard Program Files installation. */
export function gitExecutable() {
  if (process.platform === "win32" && process.env.ProgramFiles && path.isAbsolute(process.env.ProgramFiles)) {
    const root = path.join(process.env.ProgramFiles, "Git");
    const launcher = path.join(root, "cmd", "git.exe");
    for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
      const candidate = path.join(dir, "git.exe");
      if (!existsSync(candidate)) continue;
      if (candidate.toLowerCase() !== launcher.toLowerCase()) break;
      const binary = path.join(root, "mingw64", "bin", "git.exe");
      if (existsSync(binary)) return binary;
      break;
    }
  }
  return "git";
}
