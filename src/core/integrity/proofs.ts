import path from "node:path";
import { constants } from "node:fs";
import { open, readFile, realpath } from "node:fs/promises";
import type { ChangedFile, IntegrityIssue } from "./types.js";
import type { git } from "./git.js";
import { parseJsonText } from "../json-reader.js";
import { codeOnly, counterpart, regions, lineAt, type Signal } from "./proof-source.js";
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
  // Proof test suites contain escapes and holes on purpose, e.g. to check that a gate rejects them.
  if (/(?:^|\/)(?:tests?|testdata|[\w-]*Tests?)\//.test(file)) return "medium";
  if (hole(s)) {
    // Only a hole that replaces checked proof text blocks. New statements left open are review items:
    // in 1,392 real agent PRs they were disclosed scaffolds, while every silent un-proving replaced a body.
    if (matches(options.allowHoles) || !s.verified) return "medium";
  }
  if (s.kind === "proof-escape") {
    if (matches(options.trustedPaths) || /(^|\/)(std_specs|vstd)\//.test(file)) return "medium";
    // A new declaration with a verifier attribute the file already uses follows the file's convention.
    // New axioms always assert something new, so they keep the stricter count.
    const uses = old.filter((o) => o.key === s.key).length;
    const attribute = s.key.startsWith("#[");
    if (!s.verified && (uses >= 3 || (attribute && uses >= 1 && s.detail.includes("': absent →")))) return "medium";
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
    // Deleting most of a partial proof while keeping its hole loses work without adding a hole.
    for (const part of current.parts) {
      const prior = counterpart(part, old.parts, undefined, current.parts);
      const lines = (t: string) => t.split("\n").filter((l) => l.trim()).length;
      const holed = (t: string) => old.signals.concat(current.signals).some((s) => hole(s) && t.includes(s.key));
      if (prior && holed(part.text) && holed(prior.text) && lines(prior.text) - lines(part.text) >= 20)
        issues.push({
          file,
          kind: "proof-hole",
          line: lineAt(after, part.start),
          severity: "medium",
          detail: "'" + part.name + "': " + (lines(prior.text) - lines(part.text)) + " proof lines removed → hole kept",
        });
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
      // Resolve once, stay inside the repository, then stat and read through one handle so the file
      // checked is the file read.
      // A symlinked file is skipped (O_NOFOLLOW), as the integrity check reads only real repository files.
      const full = path.resolve(base, file);
      const real = await realpath(full).catch(() => undefined);
      if (!real) continue;
      const relative = path.relative(base, real);
      if (relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) continue;
      const handle = await open(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => undefined);
      if (!handle) continue;
      try {
        if (!(await handle.stat()).isFile()) continue;
        after = await handle.readFile("utf8");
      } finally {
        await handle.close();
      }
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
