import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { git } from "./integrity/git.js";
import type { MutateReport } from "./mutate.js";
import { mutantsFor, type Mutant } from "./mutants.js";

const schema = "anvil-mutate-last/v1";
const relative = ".anvil/mutate/last.json";
const bad = "Invalid saved mutation run. Run anvil mutate again.";
const missing = "No saved run. Run anvil mutate first.";
const absent = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

async function location(root: string, create: boolean) {
  const start = await realpath(root);
  const top = await realpath((await git(start, ["rev-parse", "--show-toplevel"])).trim());
  const target = path.join(start, relative);
  const name = path.relative(top, target).split(path.sep).join("/");
  // Include staged additions, staged deletions and case aliases on Windows.
  const tracked = await git(top, ["ls-files", "--with-tree=HEAD", "-z", "--", ":(icase,literal)" + name]);
  if (tracked) throw new Error("Git tracks " + relative + ". Refusing to use saved commands.");
  for (const dir of [path.join(start, ".anvil"), path.dirname(target)]) {
    if (create)
      await mkdir(dir).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "EEXIST") throw e;
      });
    if (!(await lstat(dir)).isDirectory()) throw new Error(bad);
  }
  const stat = await lstat(target).catch((e) => {
    if (!absent(e)) throw e;
    return undefined;
  });
  if (stat && (!stat.isFile() || stat.nlink !== 1 || (!create && stat.size > 16 * 1024 * 1024))) throw new Error(bad);
  return { target, top };
}

/** Keeps what `--missed` needs: also the bugs that not all tests were asked about, and a build that ANVIL found itself. */
export async function saveMutation(root: string, report: MutateReport) {
  const { target } = await location(root, true);
  const tmp = target + "." + randomUUID();
  const { base, command, setup } = report;
  const missed = [...report.missed, ...report.unsettled];
  // The record holds source lines, so it stays out of a commit also where `.anvil` is not ignored.
  await writeFile(path.join(path.dirname(target), ".gitignore"), "# ANVIL results: local only\n*\n", {
    flag: "wx",
  }).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "EEXIST") throw e;
  });
  try {
    await writeFile(tmp, JSON.stringify({ schema, base, command, setup: setup ?? null, missed }), {
      flag: "wx",
      mode: 0o600,
    });
    await rename(tmp, target);
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
}

const single = (s: unknown): s is string => typeof s === "string" && !/[\0\r\n]/.test(s);
function valid(m: Mutant) {
  return (
    m &&
    single(m.file) &&
    !/[\\:]/.test(m.file) &&
    m.file.split("/").every((p) => p && p !== "." && p !== ".." && p.toLowerCase() !== ".git") &&
    Number.isSafeInteger(m.line) &&
    m.line > 0 &&
    single(m.before) &&
    !!m.before.trim() &&
    single(m.after) &&
    m.before !== m.after &&
    single(m.kind) &&
    /^(condition|comparison|logic|return|error|call|assignment|boolean|math|number)$/.test(m.kind)
  );
}

async function source(top: string, file: string) {
  let current = top;
  for (const part of file.split("/")) {
    current = path.join(current, part);
    const stat = await lstat(current);
    if (stat.isSymbolicLink()) throw new Error(bad);
    if (current === path.join(top, file) && (!stat.isFile() || stat.size > 4_000_000)) throw new Error(bad);
  }
  return readFile(current, "utf8");
}

export async function missedMutation(root: string) {
  const { target, top } = await location(root, false).catch((e) => {
    if (absent(e)) throw new Error(missing);
    throw e;
  });
  const raw = await readFile(target, "utf8").catch((e) => {
    if (absent(e)) throw new Error(missing);
    throw e;
  });
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(bad);
  }
  if (
    data?.schema !== schema ||
    !single(data.base) ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(data.base) ||
    !single(data.command) ||
    (data.setup !== null && !single(data.setup)) ||
    !Array.isArray(data.missed) ||
    data.missed.length > 1000 ||
    !data.missed.every(valid)
  )
    throw new Error(bad);
  if (!data.missed.length) throw new Error("The saved run has no missed bugs to retry.");
  if (!data.command.trim()) throw new Error(bad);
  const groups = new Map<string, Mutant[]>();
  for (const m of data.missed as Mutant[]) {
    const list = groups.get(m.file) ?? [];
    list.push(m);
    groups.set(m.file, list);
  }
  const only: Mutant[] = [];
  const gone: string[] = [];
  for (const [file, items] of groups) {
    const text = await source(top, file).catch((e) => {
      if (absent(e)) return "";
      throw e;
    });
    const lines = text.split(/\r?\n/);
    const relocated: Mutant[] = [];
    for (const item of items) {
      let nearest = 0;
      lines.forEach((line, i) => {
        if (line === item.before && (!nearest || Math.abs(i + 1 - item.line) < Math.abs(nearest - item.line)))
          nearest = i + 1;
      });
      if (!nearest) gone.push(file + ":" + item.line);
      else relocated.push({ ...item, line: nearest });
    }
    // Never insert arbitrary replacement code from the saved JSON.
    const candidates = mutantsFor(file, text, new Set(relocated.map((m) => m.line)));
    for (const m of relocated) {
      const candidate = candidates.find((c) => c.line === m.line && c.kind === m.kind && c.after === m.after);
      if (!candidate) throw new Error(bad);
      if (!only.includes(candidate)) only.push(candidate);
    }
  }
  return { base: data.base as string, command: data.command as string, setup: data.setup as string | null, only, gone };
}
