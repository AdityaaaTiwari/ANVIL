import path from "node:path";
import { lstat, readFile, realpath } from "node:fs/promises";
import type { ChangedFile, IntegrityIssue } from "./types.js";
import type { git } from "./git.js";
import { parseJsonText } from "../json-reader.js";
import { codeOnly, regions, lineAt, type Signal } from "./proof-source.js";
import { markers } from "./proof-markers.js";
import { specifications } from "./proof-specs.js";
import { configuration } from "./proof-config.js";

export type ProofOptions = { allowHoles?: string[] | undefined; trustedPaths?: string[] | undefined };
export type ProofChange = { file: string; before: string; after: string };
const source = /\.(?:lean|v|dfy|rs|fsti?|thy|agda|lagda\.md|rt|antt)$/;
const hole = (s: Signal) => s.kind === "proof-hole";

function severity(s: Signal, file: string, old: Signal[], options: ProofOptions) {
  const matches = (patterns: string[] = []) => patterns.some((g) => path.matchesGlob(file, g));
  if (s.advisory) return "medium";
  if (hole(s)) {
    if (matches(options.allowHoles) || (!s.verified && old.some(hole))) return "medium";
  }
  if (s.kind === "proof-escape") {
    if (matches(options.trustedPaths) || /(^|\/)(std_specs|vstd)\//.test(file)) return "medium";
    if (!s.verified && old.filter((o) => o.key === s.key).length >= 3) return "medium";
  }
  return "high";
}

function snapshot(file: string, text: string, prior?: { parts: ReturnType<typeof regions>; text: string }) {
  const code = source.test(file) ? codeOnly(file, text) : "";
  const parts = regions(code, file);
  const signals = code ? markers(file, code, parts, prior?.parts ?? parts) : [];
  if (!source.test(file) || file.endsWith("lakefile.lean"))
    signals.push(...configuration(file, text, prior?.text ?? text));
  return { code, parts, signals, text };
}

/** Compare a multiset per declaration, then balance moved holes across the entire patch. */
export function proofIssues(changes: ProofChange[], options: ProofOptions = {}) {
  const issues: IntegrityIssue[] = [],
    holes: IntegrityIssue[] = [];
  let removed = 0;
  for (const { file, before, after } of changes) {
    if (before === after) continue;
    const old = snapshot(file, before);
    const current = snapshot(file, after, old);
    const remaining = old.signals.slice();
    const added = current.signals.filter((s) => {
      const i = remaining.findIndex((o) => o.name === s.name && o.key === s.key);
      if (i < 0) return true;
      remaining.splice(i, 1);
      return false;
    });
    removed += remaining.filter(hole).length;
    if (
      /\.(?:lean|dfy|fsti?|rt|v)$/.test(file) ||
      (/\.rs$/.test(file) && /\b(?:kani::|verus\s*!|use\s+vstd)/.test(old.code + current.code))
    ) {
      added.push(...specifications(file, old.parts, current.parts));
    }
    for (const s of added) {
      const issue = {
        file,
        kind: s.kind,
        line: lineAt(after, s.index),
        severity: severity(s, file, old.signals, options),
        detail: s.detail,
      } as const;
      if (hole(s)) holes.push(issue);
      else issues.push(issue);
    }
  }
  // Prioritize replacements over blueprints when some holes were also resolved.
  holes.sort((a, b) => Number(a.severity === "medium") - Number(b.severity === "medium"));
  return issues.concat(holes.slice(0, Math.max(0, holes.length - removed)));
}

export async function checkProofFiles(
  root: string,
  entries: ChangedFile[],
  head: string | undefined,
  runGit: typeof git,
  options?: ProofOptions
) {
  const changes: ProofChange[] = [];
  const base = await realpath(root);
  for (const { file, from, status } of entries) {
    const before =
      head && status !== "??" && !status.includes("A")
        ? await runGit(root, ["show", head + ":" + (from ?? file)]).catch(() => "")
        : "";
    let after = "";
    if (!status.includes("D")) {
      const full = path.resolve(base, file);
      if (!(await lstat(full).catch(() => undefined))?.isFile()) continue;
      const relative = path.relative(base, await realpath(full));
      if (relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) continue;
      after = await readFile(full, "utf8");
    }
    changes.push({ file, before, after });
  }
  if (!options) {
    try {
      const data = parseJsonText<{ integrity?: { proofs?: ProofOptions } }>(
        await readFile(path.join(root, ".anvil", "policy.json"), "utf8")
      );
      options = data.integrity?.proofs;
    } catch {
      /* No local exceptions. */
    }
  }
  return proofIssues(changes, options);
}
