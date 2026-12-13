import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Creates a directory for ANVIL's local logs. When it is `.anvil/session`, it also writes a
 * `.gitignore` containing `*`, so Guard logs, edit lists and cost rows never show up in
 * `git status` or get committed by accident (they can contain the commands an agent ran).
 */
export async function ensureLogDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  if (path.basename(directory) !== "session" || path.basename(path.dirname(directory)) !== ".anvil") return;
  try {
    await writeFile(path.join(directory, ".gitignore"), "# ANVIL session logs: local only\n*\n", { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}
