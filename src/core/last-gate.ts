import { currentFile } from "./check-file.js";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { GateEvaluation } from "./policy-engine.js";
import { ensureLogDirectory } from "./session-dir.js";

export const LAST_GATE_SCHEMA = "anvil-last-gate/v1";

export interface LastGateFinding {
  index: number;
  ruleId: string;
  id?: string;
  severity: string;
  confidence: string;
  file: string;
  line: number;
  message: string;
  title?: string;
  digest?: string;
  explanation?: string;
  /** The line number counts in the old file, because the finding is about a line that is gone. */
  removed?: boolean;
}

export interface LastGateRecord {
  schema: string;
  anvilVersion: string;
  generatedAt: string;
  passed: boolean;
  findings: LastGateFinding[];
  checkBase?: string | null;
}

export function resolveAnvilVersion(): string {
  try {
    const pkgUrl = new URL("../../package.json", import.meta.url);
    const raw = readFileSync(pkgUrl, "utf8");
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version === "string" && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback if package.json cannot be read
  }
  return "0.0.0";
}

export function lastGatePath(targetRoot: string): string {
  return path.join(path.resolve(targetRoot), ".anvil", "session", "last-gate.json");
}

/** The last `anvil check`. A gate that runs later must not take away what `anvil explain` needs. */
export function lastCheckPath(targetRoot: string): string {
  return path.join(path.dirname(lastGatePath(targetRoot)), "last-check.json");
}

/** Writes the file in one step, so that two runs at the same time cannot leave half of each. */
async function replaceFile(file: string, text: string): Promise<void> {
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, text, { encoding: "utf8", flag: "wx" });
  try {
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/**
 * A finding message without the code it quotes. Integrity messages read `kind: detail: <source line>`
 * and supply-chain ones `title: <detail>`, so only the descriptive part before the quoted text is kept.
 */
export function redactMessage(ruleId: string, message: string): string {
  const parts = message.split(": ");
  const kept = parts.slice(0, ruleId === "ANVIL-INTEGRITY" ? 2 : 1).join(": ");
  return kept.length > 120 ? kept.slice(0, 119) + "…" : kept;
}

export function buildLastGateRecord(evaluation: GateEvaluation): LastGateRecord {
  return {
    schema: LAST_GATE_SCHEMA,
    anvilVersion: resolveAnvilVersion(),
    generatedAt: new Date().toISOString(),
    passed: evaluation.passed,
    findings: evaluation.activeFindings.map((finding, idx) => ({
      index: idx + 1,
      ruleId: finding.id,
      severity: finding.severity,
      confidence: finding.confidence ?? "medium",
      file: finding.file,
      line: finding.line,
      message: redactMessage(finding.id, finding.message),
    })),
  };
}

/**
 * Persists metadata-only summary of the latest `anvil gate` run under `.anvil/session/last-gate.json`.
 * Never stores source lines or evidence, and never throws or fails the gate on write errors.
 */
export async function saveLastGateRecord(
  targetRoot: string,
  evaluation: GateEvaluation,
  onFailure?: (error: unknown) => void,
  checkBase?: string | null
): Promise<void> {
  try {
    const filePath = lastGatePath(targetRoot);
    await ensureLogDirectory(path.dirname(filePath));
    const record = buildLastGateRecord(evaluation);
    if (checkBase !== undefined) {
      record.checkBase = checkBase;
      const seen = new Map<string, string>();
      for (const finding of record.findings) {
        const original = evaluation.activeFindings[finding.index - 1]!;
        const key = finding.ruleId === "ANVIL-INTEGRITY" ? original.message.split(":", 1)[0]! : finding.ruleId;
        finding.explanation =
          key === "weakened-config" && /\btest\b.*\|\|\s*true\b/.test(original.message) ? "ignored-test-failure" : key;
        if (finding.ruleId === "ANVIL-INTEGRITY" && /\bremoved\b/.test(original.message)) finding.removed = true;
        // Details may include a literal source line, even without a second colon.
        if (finding.ruleId === "ANVIL-INTEGRITY") finding.message = key;
        const digest =
          seen.get(finding.file) ??
          (await currentFile(targetRoot, finding.file).then(
            (f) => f.digest,
            () => "unavailable"
          ));
        seen.set(finding.file, digest);
        finding.digest = digest;
      }
    }
    const text = JSON.stringify(record, null, 2) + "\n";
    await replaceFile(filePath, text);
    if (checkBase !== undefined) await replaceFile(lastCheckPath(targetRoot), text);
  } catch (error) {
    // Never fail the gate if writing .anvil/session/last-gate.json fails
    onFailure?.(error);
  }
}

/** The last check, also when a gate ran after it. */
export async function readLastCheckRecord(targetRoot: string): Promise<LastGateRecord | null> {
  return (await readRecord(lastCheckPath(targetRoot))) ?? readLastGateRecord(targetRoot);
}

export async function readLastGateRecord(targetRoot: string): Promise<LastGateRecord | null> {
  return readRecord(lastGatePath(targetRoot));
}

async function readRecord(file: string): Promise<LastGateRecord | null> {
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as Partial<LastGateRecord>;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.findings)) {
      return null;
    }
    return {
      ...(parsed.checkBase === null || typeof parsed.checkBase === "string" ? { checkBase: parsed.checkBase } : {}),
      schema: typeof parsed.schema === "string" ? parsed.schema : LAST_GATE_SCHEMA,
      anvilVersion: typeof parsed.anvilVersion === "string" ? parsed.anvilVersion : resolveAnvilVersion(),
      generatedAt: typeof parsed.generatedAt === "string" ? parsed.generatedAt : "",
      passed: Boolean(parsed.passed),
      findings: parsed.findings,
    };
  } catch {
    return null;
  }
}
