import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { looksLikeSecret } from "./agent-config-checks.js";
import { assertRelativeSafe, resolveInside } from "./harness-installer/transactions.js";
import { git } from "./integrity/git.js";
import { containsKnownSecret } from "./security-scanner.js";
import { run } from "./verified-loop.js";

const MAX_SKILL_CHARS = 2_000;
const SKILLS_DIR = ".claude/skills";
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const SAVED_BY_LEARN = "<!-- Saved by anvil learn -->";

interface LearnOptions {
  title: string;
  problem: string;
  fix: string;
  verify: string;
  evidence: string[];
  timeoutMs: number;
  unverified: boolean;
  update: boolean;
  force: boolean;
}

interface Summary {
  name: string;
  description: string;
  verified: boolean;
  verifiedAt: string;
  commit: string;
  evidence: string[];
}

interface StoredSkill {
  summary: Summary;
  verify: string | undefined;
  raw: string;
}

type Check = { passed: boolean; timedOut: boolean; exitCode: number | null; outputTail: string };

function missing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function slug(title: string): string {
  assertRelativeSafe(title);
  const name = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48)
    .replace(/-$/, "");
  assertSlug(name);
  return name;
}

function assertSlug(name: string): void {
  if (name.length > 48 || !SLUG.test(name) || WINDOWS_DEVICE.test(name)) {
    throw new Error("The skill name must be a safe slug of at most 48 lowercase letters, digits, and hyphens.");
  }
}

function containsSecret(text: string): boolean {
  if (containsKnownSecret(text) || looksLikeSecret("", text)) return true;
  for (const match of text.matchAll(/\b([\w-]+)\s*[:=]\s*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s;,]+))/g)) {
    if (looksLikeSecret(match[1]!, match[2] ?? match[3] ?? match[4] ?? "")) return true;
  }
  return false;
}

function refuseSecret(field: string, text: string): void {
  if (containsSecret(text))
    throw new Error("Possible secret in " + field + ". Remove it and use an environment variable.");
}

function descriptionWords(description: string): Set<string> {
  return new Set(
    description
      .toLowerCase()
      .normalize("NFKC")
      .replace(/^use when /, "")
      .match(/[\p{L}\p{N}]+/gu)
  );
}

function similar(left: string, right: string): boolean {
  const a = descriptionWords(left);
  const b = descriptionWords(right);
  const common = [...a].filter((word) => b.has(word)).length;
  return common > 0 && common / (a.size + b.size - common) >= 0.8;
}

function skillPath(name: string): string {
  assertSlug(name);
  return SKILLS_DIR + "/" + name + "/SKILL.md";
}

async function readSafeFile(file: string): Promise<string | undefined> {
  const info = await lstat(file).catch((error: unknown) => {
    if (!missing(error)) throw error;
    return undefined;
  });
  if (!info) return undefined;
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("Skill must be a regular file.");
  if (info.size > 4 * MAX_SKILL_CHARS) return undefined;
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const current = await lstat(file);
    const opened = await handle.stat();
    if (current.isSymbolicLink() || current.ino !== opened.ino || current.dev !== opened.dev) {
      throw new Error("Skill changed while opening it.");
    }
    if (opened.size > 4 * MAX_SKILL_CHARS) return undefined;
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}

function metadata(raw: string): string | undefined {
  return /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)?.[1];
}

function readField(header: string, key: string): unknown {
  const line = header.split(/\r?\n/).find((line) => line.startsWith(key + ":"));
  const value = line?.slice(key.length + 1).trim();
  if (value === undefined) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

async function readLearned(root: string, name: string): Promise<StoredSkill | undefined> {
  const raw = await readSafeFile(await resolveInside(root, skillPath(name)));
  if (!raw || !raw.includes(SAVED_BY_LEARN)) return undefined;
  const header = metadata(raw);
  if (!header || readField(header, "name") !== name) return undefined;
  const description = readField(header, "description");
  const verified = readField(header, "verified");
  const verifiedAt = readField(header, "verifiedAt");
  const commit = readField(header, "commit");
  const evidence = readField(header, "evidence");
  const verify = readField(header, "verify");
  if (
    typeof description !== "string" ||
    typeof verified !== "boolean" ||
    typeof verifiedAt !== "string" ||
    typeof commit !== "string" ||
    !Array.isArray(evidence) ||
    !evidence.every((item) => typeof item === "string")
  )
    return undefined;
  return {
    raw,
    summary: { name, description, verified, verifiedAt, commit, evidence: evidence as string[] },
    verify: typeof verify === "string" && verify.trim() ? verify : undefined,
  };
}

async function readAll(root: string): Promise<StoredSkill[]> {
  let directory = root;
  for (const segment of SKILLS_DIR.split("/")) {
    directory = path.join(directory, segment);
    const info = await lstat(directory).catch((error: unknown) => {
      if (!missing(error)) throw error;
      return undefined;
    });
    if (!info) return [];
    if (info.isSymbolicLink() || !info.isDirectory())
      throw new Error("Refusing a symlink or non-directory in the skills path.");
  }
  const entries = await readdir(directory, { withFileTypes: true });
  const skills: StoredSkill[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !SLUG.test(entry.name) || entry.name.length > 48 || WINDOWS_DEVICE.test(entry.name))
      continue;
    const skill = await readLearned(root, entry.name);
    if (skill) skills.push(skill);
  }
  return skills.sort((a, b) => a.summary.name.localeCompare(b.summary.name));
}

async function check(root: string, command: string, timeoutMs: number): Promise<Check> {
  const result = await run(command, [], { cwd: root, timeoutMs, shell: true, env: { CI: "1", FORCE_COLOR: "0" } });
  return {
    passed: result.exitCode === 0 && !result.timedOut,
    timedOut: result.timedOut,
    exitCode: result.exitCode,
    outputTail: result.output
      .trimEnd()
      .split(/\r?\n/)
      .slice(-20)
      .map((line) => (containsSecret(line) ? "[redacted: possible secret]" : line))
      .join("\n"),
  };
}

async function writeSkill(root: string, name: string, raw: string, replace: boolean): Promise<void> {
  const relative = skillPath(name);
  const target = await resolveInside(root, relative);
  await mkdir(path.dirname(target), { recursive: true });
  await resolveInside(root, relative);
  const temporary = path.join(path.dirname(target), ".learn-" + randomUUID() + ".tmp");
  await writeFile(temporary, raw, { encoding: "utf8", flag: "wx" });
  try {
    await resolveInside(root, relative);
    if (replace) await rename(temporary, target);
    else await link(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function saveLearnedSkill(root: string, options: LearnOptions) {
  const { title, problem, fix, verify } = options;
  for (const [field, value] of Object.entries({ title, problem, fix, verify })) {
    refuseSecret(field, value);
    if (!value.trim() || value.includes("\u0000")) throw new Error("Missing or invalid " + field + ".");
  }
  const name = slug(title);
  const description = ("Use when " + problem.trim().replace(/\s+/g, " ")).slice(0, 160).trimEnd();
  const evidence = [...new Set(options.evidence.map((item) => item.replace(/\\/g, "/")))];
  for (const item of evidence) {
    refuseSecret("evidence", item);
    await resolveInside(root, item);
  }
  const relative = skillPath(name);
  const ensureNoDuplicate = async () => {
    const file = await resolveInside(root, relative);
    const exists = await lstat(file).then(
      () => true,
      (error: unknown) => {
        if (!missing(error)) throw error;
        return false;
      }
    );
    if (exists && !options.update) throw new Error("Skill " + name + " already exists. Use --update to replace it.");
    if (options.force) return;
    const duplicate = (await readAll(root)).find(
      (skill) => skill.summary.name !== name && similar(description, skill.summary.description)
    );
    if (duplicate)
      throw new Error("Similar learned skill: " + duplicate.summary.name + ". Use --force to save anyway.");
  };
  const commit = await git(root, ["rev-parse", "--short", "HEAD"]).then(
    (sha) => sha.trim(),
    () => "none"
  );
  const summary: Summary = {
    name,
    description,
    verified: !options.unverified,
    verifiedAt: new Date().toISOString(),
    commit,
    evidence,
  };
  const render = () =>
    [
      "---",
      ...Object.entries(summary).map(([key, value]) => key + ": " + JSON.stringify(value)),
      "verify: " + JSON.stringify(verify),
      "---",
      ...(options.unverified ? ["Unverified when saved. See frontmatter for the current status.", ""] : []),
      SAVED_BY_LEARN,
      "",
      "# " + title.replace(/\s+/g, " "),
      "",
      "## Problem",
      "",
      problem,
      "",
      "## Fix",
      "",
      fix,
      "",
      "## How to check",
      "",
      ...verify.split(/\r?\n/).map((line) => "    " + line),
      "",
    ].join("\n");
  // A later failing recheck changes "true" to the one-character-longer "false".
  if (render().length + Number(summary.verified) > MAX_SKILL_CHARS)
    throw new Error("The skill exceeds 2,000 characters. Shorten the lesson or its check.");
  await ensureNoDuplicate();
  const verification = await check(root, verify, options.timeoutMs);
  if (!verification.passed && !options.unverified) return { saved: false, verification } as const;
  summary.verifiedAt = new Date().toISOString();
  await ensureNoDuplicate();
  await writeSkill(root, name, render(), options.update);
  return { saved: true, file: relative, skill: summary, verification } as const;
}

export async function listLearnedSkills(root: string): Promise<Summary[]> {
  return (await readAll(root)).map(({ summary }) => summary);
}

export async function recheckLearnedSkills(
  root: string,
  name: string | undefined,
  timeoutMs: number,
  /** Called before each stored command runs, so the user sees what a skill file makes ANVIL execute. */
  onRun: (skill: string, command: string) => void = () => {}
) {
  const skills = name ? [await readLearned(root, name)] : await readAll(root);
  if (name && !skills[0]) throw new Error("Learned skill not found: " + name);
  const results: Array<{ skill: Summary; verification?: Check }> = [];
  for (const skill of skills) {
    if (!skill) continue;
    if (!skill.verify) {
      results.push({ skill: skill.summary });
      continue;
    }
    refuseSecret("verify", skill.verify);
    onRun(skill.summary.name, skill.verify);
    const verification = await check(root, skill.verify, timeoutMs);
    const verifiedAt = new Date().toISOString();
    const updated = { ...skill.summary, verified: verification.passed, verifiedAt };
    const header = metadata(skill.raw)!;
    const updatedHeader = header
      .replace(/^verified:.*$/m, "verified: " + String(updated.verified))
      .replace(/^verifiedAt:.*$/m, "verifiedAt: " + JSON.stringify(verifiedAt));
    const target = await resolveInside(root, skillPath(updated.name));
    if ((await readSafeFile(target)) !== skill.raw)
      throw new Error("Skill changed during verification: " + updated.name);
    await writeSkill(
      root,
      updated.name,
      skill.raw.replace(header, () => updatedHeader),
      true
    );
    results.push({ skill: updated, verification });
  }
  return results;
}
