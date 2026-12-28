import path from "node:path";
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";

// A saved record is untrusted input. Do not follow links or read outside the checked directory.
export async function currentFile(root: string, file: string) {
  const parts = file.split(/[\\/]/);
  if (
    parts.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        /[:\x00-\x1f\x7f]/.test(part) ||
        /^(?:\.git|\.codex|\.claude)$/i.test(part)
    )
  )
    throw Error("Invalid finding path");
  let target = path.resolve(root);
  try {
    for (const [index, part] of parts.entries()) {
      target = path.join(target, part);
      const info = await lstat(target);
      if (index === parts.length - 1 ? !info.isFile() : !info.isDirectory()) throw Error("Unsupported file type");
    }
    const bytes = await readFile(target);
    return { digest: createHash("sha256").update(bytes).digest("hex"), text: bytes.toString("utf8") };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { digest: "missing", text: undefined };
    throw error;
  }
}
