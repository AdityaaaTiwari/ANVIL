import { parseJsonText } from "../json-reader.js";
import { git, headerName } from "./git.js";
import type { ChangedFile } from "./types.js";

/** Files that are allowed to change silently. Everything else is part of the agent's diff. */
export const IGNORED =
  /^(?:\.anvil\/|node_modules\/|dist\/|build\/(?!(?:.*\/)?(?:tests?|__tests__|spec)\/|.*[._-](?:test|spec)\.\w+$|(?:.*\/)?test_[^/]+\.py$)|coverage\/|\.next\/|target\/)/;

export async function changedFiles(
  root: string,
  base?: string,
  runGit = git,
  /** The working tree is a fresh checkout, so there is nothing uncommitted to look for. */
  committedOnly = false
): Promise<ChangedFile[]> {
  const [out, tracked] = await Promise.all([
    committedOnly ? "" : runGit(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
    base ? runGit(root, ["diff", "--no-ext-diff", "--name-status", "-z", "-M", base]) : "",
  ]);
  const entries: ChangedFile[] = [];
  if (base) {
    // Everything since `base`, committed or not: tracked changes from the diff, new files from status.
    const diff = tracked.split("\0").filter(Boolean);
    for (let i = 0; i < diff.length; i++) {
      const code = diff[i] as string;
      if (code.startsWith("R") || code.startsWith("C")) {
        const from = diff[++i] as string;
        const file = diff[++i] as string;
        if (!IGNORED.test(file)) entries.push({ status: `${code[0]} `, file, from });
      } else {
        const file = diff[++i] as string;
        if (!IGNORED.test(file)) entries.push({ status: `${code[0]} `, file });
      }
    }
    for (const entry of out.split("\0").filter((part) => part.startsWith("?? "))) {
      const file = entry.slice(3);
      if (!IGNORED.test(file)) entries.push({ status: "??", file });
    }
    return entries;
  }
  const parts = out.split("\0").filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i] as string;
    const status = entry.slice(0, 2);
    const file = entry.slice(3);
    let from: string | undefined;
    if (status.startsWith("R") || status.startsWith("C")) from = parts[++i]; // rename/copy: next part is the source
    if (!IGNORED.test(file)) entries.push({ status, file, ...(from ? { from } : {}) });
  }
  return entries;
}

const PACKAGE_CHECK_KEYS = [
  "scripts",
  "jest",
  "vitest",
  "c8",
  "nyc",
  "mocha",
  "ava",
  "eslintConfig",
  "prettier",
  "stylelint",
  "lint-staged",
  "husky",
] as const;

/** The parts of package.json that decide what "the checks pass" means: scripts plus test/lint/coverage config. */
export function scriptsOf(text: string | undefined): string {
  try {
    const pkg = parseJsonText<Record<string, unknown>>(text ?? "{}");
    return JSON.stringify(PACKAGE_CHECK_KEYS.map((key) => pkg[key] ?? null));
  } catch {
    return "invalid";
  }
}

export function toolSections(text: string, header: RegExp): string {
  const kept: string[] = [];
  let inside = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[")) inside = header.test(line);
    if (inside && line && !line.startsWith("#")) kept.push(line);
  }
  return kept.join("\n");
}

// How far back to look for the code just before a quote or slash. Testing an end-anchored pattern on
// the whole prefix at every quote is quadratic: one generated 100 KB line took seconds.
const TAIL = 200;

/** The identifier characters that end right before `end`. */
function wordBefore(line: string, end: number): string {
  let start = end;
  while (start > 0 && /[A-Za-z0-9_]/.test(line[start - 1]!)) start--;
  return line.slice(start, end);
}

/** A Rust lifetime such as `'a`, without a closing quote. */
function startsLifetime(line: string, at: number): boolean {
  const word = /'[A-Za-z_]\w*(?!')/y;
  word.lastIndex = at;
  return word.test(line);
}

/**
 * The line with the contents of string and regex literals blanked out, so text
 * that only appears inside a literal (a fixture, an error message, the
 * detector's own patterns) is not mistaken for code. Comments are kept as they
 * are: suppressions such as `// eslint-disable-line` live in comments.
 */
export function withoutLiterals(line: string): string {
  // One entry for each character. Reading the end of a growing string would copy all of it each time.
  const out: string[] = [];
  let blank = true;
  const emit = (ch: string) => {
    out.push(ch);
    if (blank && /\S/.test(ch)) blank = false;
  };
  const end = () => out.slice(-TAIL).join("");
  let quote = "";
  let keep = false;
  let regex = false;
  let inClass = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote || regex) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (regex) {
        if (ch === "[") inClass = true;
        else if (ch === "]") inClass = false;
        else if (ch === "/" && !inClass) {
          regex = false;
          emit("/");
        }
        continue;
      }
      if (ch === quote) {
        quote = "";
        emit(ch);
      } else if (keep) emit(ch);
      continue;
    }
    // A comment runs to the end of the line; keep it verbatim.
    const comment =
      (ch === "/" && (line[i + 1] === "/" || line[i + 1] === "*")) ||
      (ch === "#" && (i === 0 || /\s/.test(line[i - 1]!)) && line[i + 1] !== "[" && line[i + 1] !== "!");
    if (comment) return out.join("") + line.slice(i);
    if (ch === '"' || ch === "'" || ch === "`") {
      // An apostrophe right after a word (Rust lifetime `'a`, `don't`) is not a string,
      // unless the word is a Python string prefix (f'…', r'…', b'…').
      const word = ch === "'" ? wordBefore(line, i) : "";
      const lifetime = ch === "'" && /[<&]/.test(line[i - 1] ?? "") && startsLifetime(line, i);
      if (lifetime || (ch === "'" && word && !/^(?:[rRbBuUfF]{1,2})$/.test(word))) {
        emit(ch);
        continue;
      }
      quote = ch;
      // The key of an environment lookup is code, not text: os.environ.get("CI"), process.env["VITEST"].
      keep = /(?:\benviron(?:\.get)?\s*[([]|\bgetenv\s*\(|\bprocess\.env\s*\[)\s*$/.test(end());
      emit(ch);
      continue;
    }
    if (ch === "/") {
      const before = end().trimEnd();
      if (
        (!before && (out.length <= TAIL || blank)) ||
        /[(,=:[!&|?{};+\-*%<>~^]$/.test(before) ||
        /\breturn$/.test(before)
      ) {
        regex = true;
        inClass = false;
        emit("/");
        continue;
      }
    }
    emit(ch);
  }
  return out.join("");
}

export function isCommentLine(line: string): boolean {
  return /^\s*(?:\/\/|#(?!\[)|\*|--|;)/.test(line);
}

export interface FileDiff {
  added: string[];
  removed: string[];
}

export type HunkLines = Map<string, { added: number[]; removed: number[] }>;
export function parseDiff(diff: string, locations?: HunkLines): Map<string, FileDiff> {
  let positions: { added: number[]; removed: number[] } | undefined;
  let left = 0,
    right = 0;
  // Lines still belonging to the current hunk: removing the comment `-- x` prints `--- x`, which is no header.
  let removed = 0,
    added = 0;
  const files = new Map<string, FileDiff>();
  let current: FileDiff | undefined;
  for (const line of diff.split("\n")) {
    if (added > 0 && line.startsWith("+")) {
      added--;
      current?.added.push(line.slice(1));
      positions?.added.push(right++);
    } else if (removed > 0 && line.startsWith("-")) {
      removed--;
      current?.removed.push(line.slice(1));
      positions?.removed.push(left++);
    } else if (line.startsWith("diff --git ")) current = undefined;
    else if (line.startsWith("+++ ")) {
      const name = headerName(line);
      if (name === "/dev/null") continue;
      current = files.get(name) ?? { added: [], removed: [] };
      files.set(name, current);
      if (locations) {
        positions = locations.get(name) ?? { added: [], removed: [] };
        locations.set(name, positions);
      }
    } else if (line.startsWith("--- ")) {
      const name = headerName(line);
      if (name !== "/dev/null") {
        current = files.get(name) ?? { added: [], removed: [] };
        files.set(name, current);
      }
    } else if (line.startsWith("@@ ")) {
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))?/.exec(line);
      left = Number(header?.[1]);
      right = Number(header?.[3]);
      removed = Number(header?.[2] ?? 1);
      added = Number(header?.[4] ?? 1);
    }
  }
  return files;
}

export const countMatching = (lines: string[], pattern: RegExp): number =>
  lines.filter((line) => !isCommentLine(line) && pattern.test(line)).length;
