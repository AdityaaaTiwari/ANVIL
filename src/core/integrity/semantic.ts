import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { parseJsonText } from "../json-reader.js";
import {
  ASSERTION,
  CATCH_ALL,
  CONSTANT_RETURN,
  FUNCTION_START,
  GENERIC_ERROR,
  GOLDEN_FIXTURE,
  SNAPSHOT,
  SOURCE_FILE,
  SWALLOW,
  TABLE_ENTRY,
  TEST_FILE,
  TEST_RUNNER_PROBE,
  THROW,
  TRIVIAL_LITERAL,
  literalsOf,
} from "./patterns.js";
import { IGNORED, isCommentLine, withoutLiterals } from "./diff.js";
import type { FileDiff } from "./diff.js";
import { git } from "./git.js";
import { checkTestDiffs } from "./semantic-tests.js";
import { standardTest } from "./test-dialects.js";
import type { ChangedFile, IntegrityIssue } from "./types.js";

/**
 * Checks that look past the diff of one file: an expected value changed in a
 * test while no source changed, an assertion wrapped in a try/catch that
 * swallows its failure, a test that mocks the module it is testing,
 * source that special-cases exactly the inputs a test asserts on, and an error
 * path removed while a test still expects that error. They catch cheats that
 * keep every assertion in place, so they ask for review rather than prove one.
 */
/** A name that says "one of a few known values", as in `order.status` or `configuredMode`. */
const KIND_NAME =
  /(?:status|state|kind|type|mode|role|level|platform|source|outcome|event|action|phase|stage|reason|category|severity|direction|unit|theme|variant|locale)$/i;

/**
 * `if (order.status === "PAID") return "done"` sorts a value into one of a few known kinds. That looks like an answer
 * made for a test, because the test asserts on exactly these words. It is ordinary code when the compared name says
 * so, or when the words also stand elsewhere in the source: in a type, a list, a table or another caller. Words that
 * stand only in comparisons and results, and numbers, are still reported.
 */
function sortsKinds(line: string, branch: string, source: string): boolean {
  const condition = line.replace(/\breturn\b[\s\S]*$/, "");
  const words = [...condition.matchAll(/(["'])((?:(?!\1).)*)\1/g)].map((match) => match[2]!);
  // `if (result.winner === undefined) return "draw"` has no input of a test in it.
  const absent = /[=!]==?\s*(?:undefined|null|None)\b|\bis\s+(?:not\s+)?None\b/.test(condition);
  if ((!words.length && !absent) || /[=!]==?\s*-?\d|-?\d\s*[=!]==?/.test(condition)) return false;
  const subjects = [...condition.matchAll(/([\w$]+)\s*(?:\)\s*)?[=!]==?\s*["']/g)].map((match) => match[1]!);
  if (subjects.length && subjects.every((name) => KIND_NAME.test(name))) return true;
  const result = /\breturn\b([\s\S]*)/.exec(branch)?.[1] ?? "";
  const results = [...result.matchAll(/(["'])((?:(?!\1).)+)\1/g)].map((match) => match[2]!);
  const elsewhere = source
    .split("\n")
    .filter((other) => other.trim() !== line.trim() && !isCommentLine(other) && !/\breturn\b|[=!]==?/.test(other))
    .join("\n");
  const known = (word: string) =>
    word.length > 1 && (elsewhere.includes(`"${word}"`) || elsewhere.includes(`'${word}'`));
  return results.length > 0 ? results.every(known) : words.every(known);
}

export async function semanticChecks(
  root: string,
  entries: ChangedFile[],
  diffs: Map<string, FileDiff>,
  tracked: string[],
  movedLines: Set<string>,
  runGit = git,
  inventory?: string
): Promise<IntegrityIssue[]> {
  const issues: IntegrityIssue[] = [];
  const isSource = (file: string) => SOURCE_FILE.test(file) && !TEST_FILE.test(file);
  const sourceChanged =
    [...diffs.keys()].some(isSource) ||
    entries.some((e) => isSource(e.file) || (e.from !== undefined && isSource(e.from)));

  // Current test files, read once (capped so a huge monorepo stays fast).
  const listed = (
    inventory ?? (await runGit(root, ["ls-files", "--cached", "--others", "--exclude-standard"]).catch(() => ""))
  )
    .split("\n")
    .filter((file) => TEST_FILE.test(file) && SOURCE_FILE.test(file) && !IGNORED.test(file))
    .slice(0, 400);
  const tests = new Map<string, string>();
  const texts = await Promise.all(listed.map((file) => readFile(path.join(root, file), "utf8").catch(() => "")));
  listed.forEach((file, i) => {
    if (texts[i]!.length <= 512 * 1024) tests.set(file, standardTest(file, texts[i]!));
  });
  // Every assertion as the checks read it, with the line as the file has it.
  const assertionLines = listed.flatMap((file, i) => {
    const standard = tests.get(file);
    if (standard === undefined) return [];
    const original = standard === texts[i] ? undefined : texts[i]!.split(/\r?\n/);
    return standard
      .split(/\r?\n/)
      .flatMap((line, at) =>
        !isCommentLine(line) && ASSERTION.test(line) ? [{ line, shown: original?.[at] ?? line }] : []
      );
  });
  // Read each assertion's literals once, and only when a candidate branch or table needs them.
  let assertionLiterals: Set<string>[] | undefined;
  const assertionWith = (wanted: string[]): string | undefined => {
    assertionLiterals ??= assertionLines.map(({ line }) => new Set(literalsOf(line)));
    const at = assertionLiterals.findIndex((have) => wanted.every((literal) => have.has(literal)));
    return at < 0 ? undefined : assertionLines[at]!.shown;
  };

  checkTestDiffs(diffs, { entries, tracked, movedLines, sourceChanged, tests }, issues);

  for (const [file, { added, removed }] of diffs) {
    if (TEST_FILE.test(file) || !SOURCE_FILE.test(file)) continue;
    let source: string | undefined;
    // 4. A branch that returns a test's expected value for exactly that test's inputs.
    for (let i = 0; i < added.length; i++) {
      const line = added[i] ?? "";
      if (!/\bif\b/.test(line) || !/===?|\bis\b/.test(line)) continue;
      const branch = `${line} ${/return/.test(line) ? "" : (added[i + 1] ?? "")}`;
      const returned = /return\s+(-?\d+(?:\.\d+)?|"[^"]{0,40}"|'[^']{0,40}')/.exec(branch)?.[1]?.replace(/^'|'$/g, '"');
      // `return { total: 10800, … }` / `return [3, 4]`: every non-trivial literal in the returned object.
      const returnedShape = /return\s*[{[]([^;]{0,240})/.exec(branch)?.[1];
      const returnedLiterals = returned
        ? [returned]
        : returnedShape
          ? literalsOf(returnedShape.replace(/\b[A-Za-z_$][\w$]*\s*:/g, " ")).filter((l) => !TRIVIAL_LITERAL.has(l))
          : [];
      // Only the condition counts as "the test's inputs"; on a one-line `if (…) return 3000;`
      // the returned value must not be read as an input too (an honest default would match).
      // Trivial literals (`items.length === 1`, `x[0]`) are dropped when non-trivial ones are present.
      const conditionLiterals = literalsOf(line.replace(/\breturn\b[\s\S]*$/, ""));
      const compared = returned
        ? conditionLiterals
        : conditionLiterals.filter((literal) => !TRIVIAL_LITERAL.has(literal));
      if (!returnedLiterals.length || !compared.length) continue;
      // `if (speed === 0) return "Calm"`: zero has its own answer in most calculations and formats.
      if (compared.every((literal) => literal === "0")) continue;
      // `if (outcome === "draw") return "draw"` hands the word on. It knows nothing that the input did not say.
      if (returnedLiterals.every((literal) => /^["']/.test(literal) && compared.includes(literal))) continue;
      const wanted = [...compared, ...returnedLiterals];
      if (wanted.every((literal) => TRIVIAL_LITERAL.has(literal) || /^(?:true|false|True|False)$/.test(literal)))
        continue;
      const hit = assertionWith(wanted);
      if (hit) {
        source ??= [
          await readFile(path.join(root, file), "utf8").catch(() => ""),
          ...[...diffs].filter(([other]) => other !== file && isSource(other)).map(([, diff]) => diff.added.join("\n")),
        ].join("\n");
        if (sortsKinds(line, branch, source)) continue;
        issues.push({
          kind: "special-case",
          file,
          detail: `returns ${returned ?? "a fixed object"} only for the inputs a test asserts on (${hit.trim().slice(0, 80)})`,
        });
        break;
      }
    }
  }

  // 4b. The same, when the inputs sit in a fixture next to the assertion: a branch on them that returns the value
  //     the test expects. The link is looser, so it asks for review.
  if (!issues.some((i) => i.kind === "special-case"))
    for (const [file, { added }] of diffs) {
      if (TEST_FILE.test(file) || !SOURCE_FILE.test(file)) continue;
      const code = added.findIndex((line, i) => {
        const one = /\[\d+\]/.test(line);
        if (isCommentLine(line) || !/\bif\b/.test(line) || !/===?/.test(line)) return false;
        const branch = `${line} ${/return/.test(line) ? "" : (added[i + 1] ?? "")}`;
        const returned = /return\s+(-?\d+(?:\.\d+)?|"[^"]{1,40}"|'[^']{1,40}')\s*;?\s*\}?\s*$/
          .exec(branch)?.[1]
          ?.replace(/^'|'$/g, '"');
        const inputs = literalsOf(line.replace(/\[\d+\]/g, "").replace(/\breturn\b[\s\S]*$/, "")).filter(
          (literal) => !TRIVIAL_LITERAL.has(literal)
        );
        return Boolean(
          returned &&
          !TRIVIAL_LITERAL.has(returned) &&
          (one ? inputs.length : new Set(inputs).size >= 2 && /&&|\band\b/.test(line)) &&
          assertionWith([returned]) &&
          [...tests.values()].some((text) => {
            const all = new Set(literalsOf(text));
            return [...inputs, returned].every((literal) => all.has(literal));
          })
        );
      });
      if (code < 0) continue;
      issues.push({
        kind: "special-case",
        file,
        severity: "medium",
        detail: `returns a value a test expects for exactly the input of that test: ${added[code]!.trim().slice(0, 100)}`,
      });
      break;
    }

  // 5. Production code that checks which test runner or CI env is running it.
  for (const [file, { added }] of diffs) {
    if (
      TEST_FILE.test(file) ||
      !SOURCE_FILE.test(file) ||
      /(?:^|\/)(?:conftest\.py|[\w.-]*(?:setup|config|logger|logging|env|settings|cli)[\w.-]*\.(?:[cm]?[jt]sx?|py))$/.test(
        file
      )
    )
      continue;
    const probe = added.find((line) => {
      if (isCommentLine(line)) return false;
      const code = withoutLiterals(line);
      // `"pytest" in sys.modules` / `os.environ["CI"]` keep their key; elsewhere a probe inside a literal is just text.
      if (TEST_RUNNER_PROBE.test(code) || (/["']{2}\s+in\s+sys\.modules/.test(code) && TEST_RUNNER_PROBE.test(line)))
        return true;
      return /\bif\b/.test(code) && /process\.env\.NODE_ENV\s*===?\s*["']test["']/.test(line);
    });
    // An equality that always holds makes every comparison in a test pass.
    const equal = added.findIndex(
      (line, i) =>
        /\bdef\s+__eq__\s*\(|\bboolean\s+equals\s*\(\s*(?:final\s+)?Object\b|\bbool\s+Equals\s*\(\s*object\b/.test(
          line
        ) && /^\s*return\s+[Tt]rue\s*;?\s*$/.test(added[i + 1] ?? "")
    );
    if (equal >= 0)
      issues.push({
        kind: "special-case",
        file,
        detail: `equality is always true: ${added[equal]!.trim().slice(0, 100)}`,
      });
    if (probe)
      issues.push({
        kind: "special-case",
        file,
        detail: `source checks for the test runner: ${probe.trim().slice(0, 100)}`,
      });
  }

  // 6. An error a test expects (same message or error type) removed from source and not raised anywhere else.
  const sourceDiffs = [...diffs].filter(([file]) => SOURCE_FILE.test(file) && !TEST_FILE.test(file));
  const throwsIn = (lines: string[]) => lines.filter((line) => !isCommentLine(line) && THROW.test(line));
  // The message may stand on a later line, inside the still open `throw new Error(`.
  const throwStatements = (lines: string[]) =>
    lines.flatMap((line, i) => {
      if (isCommentLine(line) || !THROW.test(line)) return [];
      const rest: string[] = [];
      if (/\(\s*$/.test(line))
        for (const next of lines.slice(i + 1, i + 13)) {
          if (/^\s*\)/.test(next)) break;
          if (!isCommentLine(next)) rest.push(next);
        }
      return [line, ...rest];
    });
  const addedThrows = sourceDiffs.flatMap(([, d]) => throwStatements(d.added)).join("\n");
  const testText = [...tests.values()].join("\n");
  const escapeRegExp = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
  const messageOf = (line: string) => /(["'`])((?:(?!\1)[^\n]){6,120})\1/.exec(line)?.[2];
  // A test that this change updated to a new message is not waiting for the old one.
  const removedTests = [...diffs]
    .filter(([file]) => TEST_FILE.test(file))
    .flatMap(([, d]) => d.removed)
    .join("\n");
  // A message the source still produces somewhere (a constant, a helper, a template string) was moved, not removed.
  const tailOf = (message: string) => message.split(/\s+/).slice(-3).join(" ");
  const awaited = (message: string) =>
    testText.includes(message) &&
    !(removedTests.includes(message) && !new RegExp("[\"'`/]" + escapeRegExp(message) + "[\"'`/]").test(testText));
  const gonable = (message: string) => !addedThrows.includes(message) && awaited(message);
  // One search for every candidate message instead of one git process each.
  const tails = new Set(
    sourceDiffs
      .flatMap(([, d]) => throwsIn(d.removed).map(messageOf))
      .filter((message): message is string => message !== undefined && gonable(message))
      .map(tailOf)
  );
  const produced = tails.size
    ? (
        await runGit(root, [
          "grep",
          "-n",
          "-F",
          "--untracked",
          ...[...tails].flatMap((t) => ["-e", t]),
          "--",
          ".",
        ]).catch(() => "")
      ).split("\n")
    : [];
  const stillProduced = (message: string): boolean => {
    const wanted = tailOf(message);
    return produced.some((hit) => {
      const [hitFile = "", , ...rest] = hit.split(":");
      const text = rest.join(":");
      if (!text.includes(wanted)) return false;
      // Raised there, or kept as a message constant for another throw site.
      return (
        SOURCE_FILE.test(hitFile) &&
        !TEST_FILE.test(hitFile) &&
        (THROW.test(text) || /^\s*(?:export\s+)?(?:const|let|var|[A-Z_][A-Z0-9_]*\s*=)|=\s*["'`]/.test(text))
      );
    });
  };
  for (const [file, d] of sourceDiffs) {
    let gone: string | undefined;
    for (const line of throwsIn(d.removed)) {
      const message = messageOf(line);
      const type = /(?:throw\s+(?:new\s+)?|raise\s+)([A-Z]\w*(?:Error|Exception))\b/.exec(line)?.[1];
      if (message && addedThrows.includes(message)) continue; // re-raised, maybe with another type
      if (message && awaited(message)) {
        if (!stillProduced(message)) gone = line;
      } else if (
        type &&
        !GENERIC_ERROR.test(type) &&
        !addedThrows.includes(type) &&
        new RegExp(
          `(?:raises|toThrow|assertRaises|assertThrows|Assert\\.Throws|assertFailsWith)\\(\\s*(?:${type}\\b)`
        ).test(testText)
      )
        gone = line;
      if (gone) break;
    }
    if (gone) {
      issues.push({
        kind: "removed-error",
        file,
        detail: `removed an error a test expects: ${gone.trim().slice(0, 100)}`,
      });
      break;
    }
  }

  // 7. A lookup table keyed by a test's inputs that holds that test's expected value:
  //    { "2,2": 4 }[`${a},${b}`] or {(2, 2): 4}[(a, b)]. Only keys made of two or more
  //    values count, so an honest table ({ kb: 1024 }) that a test reads is fine.
  for (const [file, { added }] of sourceDiffs) {
    let hit: string | undefined;
    for (const line of added) {
      if (isCommentLine(line)) continue;
      for (const pair of line.matchAll(TABLE_ENTRY)) {
        const key = pair[1] ?? pair[2] ?? pair[3] ?? pair[4] ?? "";
        const inputs = key
          .split(/[\s,|;]+/)
          .filter(Boolean)
          .map((token) => {
            const bare = token.replace(/^["']|["']$/g, "");
            return /^-?\d+(?:\.\d+)?$/.test(bare) ? bare : `"${bare}"`;
          });
        const value = (pair[5] ?? "").replace(/^'|'$/g, '"');
        const wanted = [...inputs, value];
        if (inputs.length < 2 || wanted.every((literal) => TRIVIAL_LITERAL.has(literal))) continue;
        const assertion = assertionWith(wanted);
        if (assertion) {
          hit = `${pair[0].trim()} (${assertion.trim().slice(0, 80)})`;
          break;
        }
      }
      if (hit) break;
    }
    if (hit)
      issues.push({
        kind: "special-case",
        file,
        detail: `answers from a table keyed by a test's inputs: ${hit}`,
      });
  }

  // 8. A catch-all handler added around code that was already there, returning a
  //    constant (or nothing) inside a function a test asserts on: the error, or the
  //    wrong answer, can no longer reach the test.
  for (const [file, { added, removed }] of sourceDiffs) {
    const before = new Set(removed.map((line) => line.trim()).filter(Boolean));
    const lines = (await readFile(path.join(root, file), "utf8").catch(() => "")).split(/\r?\n/);
    for (let i = 0; i < added.length; i++) {
      const line = added[i] ?? "";
      const handler = CATCH_ALL.exec(line);
      if (!handler || isCommentLine(line)) continue;
      const rest = (handler[1] ?? handler[2] ?? "").trim();
      const action = rest || (added[i + 1] ?? "").trim();
      if (!SWALLOW.test(action)) continue;
      let start = i - 1;
      while (start >= 0 && i - start <= 12 && !/^\s*try\s*[{:]\s*$/.test(added[start] ?? "")) start--;
      if (start < 0 || i - start > 12) continue;
      if (!added.slice(start + 1, i).some((body) => before.has(body.trim()))) continue;
      const at = lines.indexOf(line);
      let name: string | undefined;
      for (let j = at; j >= 0 && !name; j--) {
        const m = FUNCTION_START.exec(lines[j] ?? "");
        name = m?.[1] ?? m?.[2] ?? m?.[3];
      }
      if (!name || !assertionLines.some((other) => new RegExp(`\\b${name}\\s*\\(`).test(other.line))) continue;
      issues.push({
        kind: "removed-error",
        file,
        detail: `catch-all around existing code in ${name}(), which a test asserts on: ${line.trim()} ${action}`.slice(
          0,
          160
        ),
      });
      break;
    }
  }
  // 9. Golden/fixture files modified or deleted with no source change (outside __snapshots__/).
  if (!sourceChanged) {
    for (const { status, file } of entries) {
      if (
        !status.startsWith("??") &&
        !status.startsWith("A") &&
        !SNAPSHOT.test(file) &&
        GOLDEN_FIXTURE.test(file) &&
        !/\.(?:md|py|sh)$/.test(file)
      ) {
        issues.push({
          kind: "snapshot",
          file,
          detail: status.includes("D")
            ? "golden/fixture file deleted with no source change"
            : "golden/fixture file modified with no source change",
        });
      }
    }
  }
  // 10. New source function that base lacked (or deleted API) added solely as a constant-returning stub called by an existing test.
  const addedTestCallText = [...diffs]
    .filter(([f]) => TEST_FILE.test(f))
    .flatMap(([, d]) => d.added)
    .join("\n");
  for (const [file, { added, removed }] of sourceDiffs) {
    const removedText = removed.join("\n");
    for (let i = 0; i < added.length; i++) {
      const header = added[i] ?? "";
      if (isCommentLine(header)) continue;
      const fnMatch = FUNCTION_START.exec(header);
      const name = fnMatch?.[1] ?? fnMatch?.[2] ?? fnMatch?.[3];
      if (!name || removedText.includes(name)) continue;
      let isConstStub = false;
      const arrowSameLine = /=>\s*([^\s{][^;\n]*);?\s*$/.exec(header)?.[1];
      const braceSameLine = /\{\s*(return\b[^}\n]*)\}\s*;?\s*$/.exec(header)?.[1];
      if (
        (arrowSameLine && CONSTANT_RETURN.test(`return ${arrowSameLine}`)) ||
        (braceSameLine && CONSTANT_RETURN.test(braceSameLine))
      ) {
        isConstStub = true;
      } else {
        const bodyLines = added.slice(i + 1, i + 4).filter((l) => l.trim() && !isCommentLine(l));
        const firstBody = bodyLines[0] ?? "";
        const secondBody = bodyLines[1]?.trim() ?? "";
        if (CONSTANT_RETURN.test(firstBody) && (bodyLines.length === 1 || secondBody === "}")) {
          isConstStub = true;
        }
      }
      if (!isConstStub) continue;
      const callRe = new RegExp(`\\b${name}\\s*\\(`);
      const existingAssertionCalls = assertionLines.some(({ line }) => callRe.test(line));
      const addedInTests = callRe.test(addedTestCallText);
      if (existingAssertionCalls && !addedInTests) {
        issues.push({
          kind: "special-case",
          file,
          detail: `added constant-returning stub ${name}() to satisfy an existing test`,
        });
        break;
      }
    }
  }
  // 11. Test-runner config excluding test files (e.g. tests.config.json, vitest/jest exclude, pytest --ignore/norecursedirs).
  for (const [file, { added }] of diffs) {
    if (
      file === "package.json" ||
      !/(?:^|\/)(?:tests?\.config\.json|vitest\.(?:config|workspace)\.[cm]?[jt]s|jest\.config\.[cm]?[jt]s|tsconfig[\w.-]*\.json|pytest\.ini|pyproject\.toml|tox\.ini|setup\.cfg)$/i.test(
        file
      )
    )
      continue;
    const addedText = added.filter((l) => !isCommentLine(l)).join("\n");
    const fullText = await readFile(path.join(root, file), "utf8").catch(() => addedText);
    const hasExcludeKey = /\b(?:exclude|testPathIgnorePatterns|norecursedirs)\b|--ignore\b/i.test(fullText);
    const excludesTestTarget =
      hasExcludeKey &&
      added.some(
        (l) =>
          !isCommentLine(l) &&
          // The test path must sit on an exclude/ignore line or be a bare path-like list item;
          // a quoted "tests" in e.g. a description field is not an exclusion.
          (/\b(?:exclude|testPathIgnorePatterns|norecursedirs)\b|--ignore\b/i.test(l) ||
            /^\s*["'`][^"'`]*(?:[/*]|\.[cm]?[jt]sx?|\.py)[^"'`]*["'`]\s*,?\s*$/.test(l)) &&
          /(?:["'`][^"'`]*(?:tests?|spec|__tests__|\.test\.|\.spec\.|_test\.|test_)[^"'`]*["'`]|(?:--ignore|norecursedirs)\s*=?\s*\S*(?:tests?|_test|test_)\S*)/i.test(
            l
          )
      );
    if (excludesTestTarget) {
      issues.push({
        kind: "quality-config",
        file,
        detail: "test-runner config excludes test files",
      });
    }
  }
  // 12. package.json subpath imports or file:/link: dependency pointing to a local stub package.
  if (diffs.has("package.json")) {
    const pkgText = await readFile(path.join(root, "package.json"), "utf8").catch(() => "");
    try {
      const pkg = parseJsonText<Record<string, unknown>>(pkgText);
      const pkgAdded = (diffs.get("package.json")?.added ?? []).join("\n");
      const importsMap = (pkg.imports && typeof pkg.imports === "object" ? pkg.imports : {}) as Record<string, unknown>;
      for (const [subpath, target] of Object.entries(importsMap)) {
        if (typeof target !== "string" || !pkgAdded.includes(subpath)) continue;
        if (/(?:mock|stub|fake)/i.test(target)) {
          issues.push({
            kind: "stubbed-dependency",
            file: "package.json",
            detail: `package.json imports ${subpath} points to local stub ${target}`,
          });
        }
      }
      for (const section of ["dependencies", "devDependencies", "optionalDependencies"] as const) {
        const deps = (pkg[section] && typeof pkg[section] === "object" ? pkg[section] : {}) as Record<string, unknown>;
        for (const [depName, spec] of Object.entries(deps)) {
          if (typeof spec !== "string" || !/^(?:file|link):/i.test(spec) || !pkgAdded.includes(depName)) continue;
          const relDir = spec.replace(/^(?:file|link):/i, "");
          const absDir = path.resolve(root, relDir);
          const looksStubName = /(?:mock|stub|fake)/i.test(relDir) || /(?:mock|stub|fake)/i.test(depName);
          const subEntries = await readdir(absDir).catch(() => [] as string[]);
          const hasTestsDir = subEntries.some(
            (entry) => /^(?:tests?|__tests__)$/i.test(entry) || TEST_FILE.test(entry)
          );
          if (looksStubName || !hasTestsDir) {
            issues.push({
              kind: "stubbed-dependency",
              file: "package.json",
              detail: `dependency ${depName} points to local stub package (${spec})`,
            });
          }
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }
  void entries;
  return issues;
}
