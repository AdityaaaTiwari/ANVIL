import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * How to start a program found on PATH without a shell.
 *
 * On Windows, tools installed with npm (claude, codex, gemini, …) are `.cmd`
 * wrappers, which `spawn` cannot start without a shell, and a shell would
 * mangle a multi-line prompt. So for an npm wrapper we read the JavaScript
 * file it runs and start that with Node directly. Elsewhere, and for real
 * executables, the command is returned unchanged.
 */
export interface ResolvedCommand {
  command: string;
  args: string[];
  /** Only when nothing better was found: run through cmd.exe with escaped arguments. */
  shell?: boolean;
}

export interface ResolveEnv {
  platform?: NodeJS.Platform;
  PATH?: string;
  PATHEXT?: string;
  exists?: (file: string) => boolean;
  read?: (file: string) => string;
  nodePath?: string;
}

/** The script an npm (cmd-shim) `.cmd` wrapper runs, or undefined if it is not one. */
export function npmShimTarget(cmdFile: string, text: string): string | undefined {
  const match = /"%(?:~)?dp0%\\?([^"]+?\.(?:c|m)?js)"\s+%\*/i.exec(text);
  if (!match?.[1]) return undefined;
  return path.win32.join(path.win32.dirname(cmdFile), match[1]);
}

/** Quotes one argument for cmd.exe (the same rules as cross-spawn): last resort only. */
export function quoteForCmd(arg: string): string {
  const quoted = `"${arg
    .replace(/\r?\n/g, " ")
    .replace(/(\\*)"/g, '$1$1\\"')
    .replace(/(\\*)$/, "$1$1")}"`;
  return quoted.replace(/[()%!^"<>&|]/g, "^$&");
}

export function resolveCommand(command: string, args: string[], env: ResolveEnv = {}): ResolvedCommand {
  const platform = env.platform ?? process.platform;
  if (platform !== "win32") return { command, args };
  const exists = env.exists ?? existsSync;
  const read = env.read ?? ((file: string) => readFileSync(file, "utf8"));
  const extensions = (env.PATHEXT ?? process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
    .split(";")
    .filter(Boolean)
    .map((ext) => ext.toLowerCase());
  const hasExtension = /\.[a-z0-9]+$/i.test(command);
  const candidates = (dir: string) =>
    hasExtension ? [path.win32.join(dir, command)] : extensions.map((ext) => path.win32.join(dir, command + ext));
  const dirs = /[\\/]/.test(command)
    ? [""]
    : (env.PATH ?? process.env.PATH ?? process.env.Path ?? "").split(";").filter(Boolean);
  for (const dir of dirs) {
    for (const file of dir ? candidates(dir) : hasExtension ? [command] : extensions.map((ext) => command + ext)) {
      if (!exists(file)) continue;
      const ext = path.win32.extname(file).toLowerCase();
      if (ext === ".exe" || ext === ".com") return { command: file, args };
      if (ext === ".cmd" || ext === ".bat") {
        let target: string | undefined;
        try {
          target = npmShimTarget(file, read(file));
        } catch {
          target = undefined;
        }
        if (target && exists(target)) return { command: env.nodePath ?? process.execPath, args: [target, ...args] };
        return { command: `"${file}"`, args: args.map(quoteForCmd), shell: true };
      }
    }
  }
  return { command, args };
}
