import path from "node:path";
import { readLastCheckRecord } from "../core/last-gate.js";
import { currentFile } from "../core/check-file.js";
import { explainRule } from "../core/explanations.js";
import { git, TEXT_DIFF } from "../core/integrity/git.js";
import { baseText } from "../core/policy-comparison.js";
import { containsKnownSecret } from "../core/security-scanner.js";
import { cliJson } from "./cli-json.js";
import { followUp } from "./check.js";
import { parseCommandArgs } from "./arg-parse.js";

/**
 * A literal given to a secret name, or credentials in an address. A name alone is not a secret:
 * someone who removed `verifyToken` has to see that line.
 */
const SECRET_VALUE =
  /(?:passw(?:or)?d|token|credential|secret|api[_-]?key|authorization)[\w-]*["'`\]]*\s*[:=]{1,3}\s*(?:["'`](?!["'`])|[^\s()[\]{},;"'`]+\s*$|(?:bearer|basic)\s)|:\/\/[^/\s]+@|\b(?:bearer|basic)\s+[\w+/=.~-]{8}/i;

function excerpt(text: string | undefined, at: number, hide: boolean) {
  if (text === undefined) return [];
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  const start = Math.max(0, Math.min(at - 5, lines.length - 12));
  const sensitive = hide || text.includes("\0") || text.includes("PRIVATE KEY-----");
  return lines.slice(start, start + 12).map((line, i) => ({
    line: start + i + 1,
    text:
      sensitive || containsKnownSecret(line) || SECRET_VALUE.test(line)
        ? "[redacted]"
        : line.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ""),
  }));
}

// Use the hunk on either side of the edit. Removed checks can refer to an old line.
export function anchors(diff: string, line: number, gone = false) {
  let shift = 0;
  for (const m of diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const old = Number(m[1]),
      removed = Number(m[2] ?? 1),
      now = Number(m[3]),
      added = Number(m[4] ?? 1);
    if (gone && line) {
      if (line >= old && line < old + removed) return [line, Math.max(1, now + Math.min(line - old, added))] as const;
      if (old <= line) shift += added - removed;
      continue;
    }
    if (!line || (line >= now && line < now + added) || (!added && line >= old && line < old + removed)) {
      const offset = Math.max(0, line - now);
      return [
        old + Math.min(offset, Math.max(0, removed - 1)),
        now + Math.min(offset, Math.max(0, added - 1)),
      ] as const;
    }
    if (now <= line) shift += removed - added;
  }
  return gone
    ? ([Math.max(1, line), Math.max(1, line + shift)] as const)
    : ([Math.max(1, line + shift), Math.max(1, line)] as const);
}

export async function runExplain(_command: string, rest: string[]) {
  const json = rest.includes("--json");
  const [raw, ...args] = rest.filter((x) => x !== "--json");
  const { path: root } = parseCommandArgs(args, [], []);
  const error = (message: string) => {
    process.exitCode = 2;
    if (json) process.stdout.write(cliJson("explain", { error: message }) + "\n");
    else process.stderr.write(message + "\n");
  };
  const command = followUp();
  const suffix = root === process.cwd() ? "" : " " + JSON.stringify(root);
  const again = command + " check" + suffix;
  const number = Number(raw);
  if (!/^[1-9]\d*$/.test(raw ?? "") || !Number.isSafeInteger(number))
    return error("Choose a finding number from " + again + ".");
  const record = await readLastCheckRecord(root);
  if (record?.checkBase === undefined) return error("No saved check is available, so run " + again + " first.");
  const finding = record.findings[number - 1];
  if (!finding || finding.index !== number)
    return error(
      "Finding " + number + " is missing from the last check, so run " + again + " to see the current numbers."
    );
  const { file, ruleId, explanation, digest, line } = finding;
  const story = explanation && explainRule(explanation);
  if (!story || typeof file !== "string" || !Number.isInteger(line) || line < 0)
    return error("This result is incomplete, so run " + again + " again.");
  const base = record.checkBase;
  let before: string | undefined,
    diff = "";
  const current = await currentFile(root, file).catch(() => undefined);
  if (!current || current.digest !== digest)
    return error("The file changed or is unavailable, so run " + again + " again.");
  if (base !== null) {
    try {
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base)) throw Error();
      before = await baseText(root, base, file.replaceAll("\\", "/"));
      if (before !== undefined)
        diff = await git(root, ["--literal-pathspecs", "diff", ...TEXT_DIFF, "--no-renames", "-U0", base, "--", file]);
    } catch {
      return error("The saved Git base or file is unavailable, so run " + again + " again.");
    }
  }
  const [from, to] = anchors(diff, line, finding.removed === true);
  const hide =
    /^(?:exposed-|private-|ANVIL-BIN-|ANVIL-AGENT-001)/.test(ruleId) ||
    /(?:^|[\\/])\.env(?:\.|$)|\.(?:pem|key|p12|pfx)$/i.test(file);
  const [what, why, correction] = story;
  let fix = correction;
  if (/^ANVIL-R\d+$/.test(ruleId))
    fix +=
      " If your policy allows inline suppressions, put anvil-disable-next-line " +
      ruleId +
      " -- reason in a comment above the line and give the actual reason.";
  if (explanation === "weakened-safeguard")
    fix += " For an approved exception, integrity.safeguards.allow accepts file patterns in the policy.";
  if (explanation === "proof-hole")
    fix += " For a reviewed exception, check integrity.proofs.allowHoles in the policy.";
  const feedback = command + " feedback " + number + suffix;
  const data = {
    number,
    ruleId,
    file,
    line,
    base,
    what,
    before: excerpt(before, from, hide),
    after: excerpt(current.text, to, hide),
    why,
    fix,
    feedback,
  };
  if (json) return void process.stdout.write(cliJson("explain", data) + "\n");
  const section = (label: string, rows: typeof data.before, empty: string) => [
    label,
    ...(rows.length ? rows.map((r) => file + ":" + r.line + "  " + r.text) : [empty]),
  ];
  process.stdout.write(
    [
      "What was found",
      what,
      "",
      ...section(
        "Before",
        data.before,
        base
          ? "No previous lines in " + file + "."
          : "The check covered the whole repository without a comparison base."
      ),
      "",
      ...section("After", data.after, "No current lines in " + file + "."),
      "",
      "Why it matters",
      why,
      "",
      "How to fix it",
      fix,
      "",
      "False positive? " + feedback,
      "",
    ].join("\n")
  );
}
