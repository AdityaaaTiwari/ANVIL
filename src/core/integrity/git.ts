import { execFile } from "node:child_process";

const MAX_TAIL = 4000;
export const tail = (text: string, size = MAX_TAIL) => (text.length > size ? "…" + text.slice(-size) : text);

/** Runs git and returns stdout only: warnings on stderr (such as Windows CRLF notices) must not mix into parsed output. */
export function git(root: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    // anvil-disable-next-line ANVIL-R002 -- fixed "git" executable with an argument array, no shell
    execFile(
      "git",
      args,
      { cwd: root, timeout: 60_000, maxBuffer: 256 * 1024 * 1024, encoding: "utf8", windowsHide: true },
      (error, stdout, stderr) => {
        if (error) reject(new Error(`git ${args.join(" ")} failed: ${tail(`${stdout}${stderr}`, 300)}`));
        else resolve(stdout);
      }
    );
  });
}
