import { cliJson } from "./cli-json.js";
import os from "node:os";
import path from "node:path";
import { readLastGateRecord, resolveAnvilVersion, type LastGateFinding } from "../core/last-gate.js";

const ISSUE_BASE_URL = "https://github.com/AdityaaaTiwari/ANVIL/issues/new";
const ISSUE_TEMPLATE = "false-positive.yml";
const MAX_URL_LENGTH = 7999;

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  ".ts": "TypeScript",
  ".tsx": "TypeScript (TSX)",
  ".mts": "TypeScript",
  ".cts": "TypeScript",
  ".js": "JavaScript",
  ".jsx": "JavaScript (JSX)",
  ".mjs": "JavaScript",
  ".cjs": "JavaScript",
  ".py": "Python",
  ".go": "Go",
  ".rs": "Rust",
  ".java": "Java",
  ".kt": "Kotlin",
  ".kts": "Kotlin",
  ".cs": "C#",
  ".fs": "F#",
  ".rb": "Ruby",
  ".php": "PHP",
  ".swift": "Swift",
  ".sh": "Shell",
  ".bash": "Shell",
  ".zsh": "Shell",
  ".ps1": "PowerShell",
  ".yaml": "YAML",
  ".yml": "YAML",
  ".json": "JSON",
  ".toml": "TOML",
  ".md": "Markdown",
};

function inferLanguage(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (!ext) return "unknown";
  return EXTENSION_LANGUAGE_MAP[ext] ?? ext.slice(1).toUpperCase();
}

function summarizeLocation(filePath: string, includePath: boolean): string {
  if (includePath) return filePath;
  const ext = path.extname(filePath).toLowerCase() || "(no ext)";
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  const parts = normalized.split("/").filter(Boolean);
  const depth = Math.max(0, parts.length - 1);
  return `${ext}, depth ${depth}`;
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 1))}…`;
}

function buildIssueUrl(fields: Record<string, string>): string {
  const build = (whyValue: string): string => {
    const params = new URLSearchParams();
    params.set("template", ISSUE_TEMPLATE);
    for (const [key, value] of Object.entries(fields)) {
      const effective = key === "why" ? whyValue : value;
      if (effective !== "") {
        params.set(key, effective);
      }
    }
    return `${ISSUE_BASE_URL}?${params.toString()}`;
  };

  let why = fields.why ?? "";
  let url = build(why);
  if (url.length <= MAX_URL_LENGTH || why.length === 0) {
    return url;
  }

  let low = 0;
  let high = why.length;
  let best = build("");
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidateWhy = mid === 0 ? "" : `${why.slice(0, mid)}…`;
    const candidateUrl = build(candidateWhy);
    if (candidateUrl.length <= MAX_URL_LENGTH) {
      best = candidateUrl;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

function formatListLine(finding: LastGateFinding): string {
  const rule = finding.ruleId || finding.id || "UNKNOWN";
  const msg = truncateText((finding.message || finding.title || "").replace(/\s+/g, " ").trim(), 72);
  return `${finding.index}  ${finding.severity}  ${rule}  ${finding.file}:${finding.line}  ${msg}`;
}

function printHelp(): void {
  process.stdout.write(`Usage: anvil feedback [--list] [<number>] [path] [options]

Build a prefilled GitHub false-positive issue link from the last \`anvil gate\` run.
Nothing is sent automatically and no network calls are made.

Options:
  --list            List numbered findings from the latest gate run
  --why TEXT        Explain why the finding is a false positive
  --include-path    Include the repository-relative file path (default sends extension + depth only)
  --json            Output { url, fields } as JSON
  --help            Show this help message
`);
}

export async function runFeedback(_command: string, rest: string[]): Promise<void> {
  if (rest.includes("--help") || rest.includes("-h") || rest[0] === "help") {
    printHelp();
    return;
  }

  const isList = rest.includes("--list");
  const isJson = rest.includes("--json");
  const includePath = rest.includes("--include-path");

  let why = "";
  const whyIdx = rest.indexOf("--why");
  if (whyIdx >= 0 && typeof rest[whyIdx + 1] === "string" && !rest[whyIdx + 1]!.startsWith("--")) {
    why = rest[whyIdx + 1]!;
  }

  const positional = rest.filter((arg, index) => {
    if (arg.startsWith("--") || arg === "-h") return false;
    if (whyIdx >= 0 && index === whyIdx + 1) return false;
    return true;
  });

  if (isList) {
    const targetPath = path.resolve(positional[0] ?? ".");
    const record = await readLastGateRecord(targetPath);
    if (!record) {
      process.stderr.write("No gate result yet. Run `anvil gate` first.\n");
      process.exitCode = 1;
      return;
    }
    if (record.findings.length === 0) {
      process.stdout.write("No findings in the last gate run.\n");
      return;
    }
    for (const finding of record.findings) {
      process.stdout.write(`${formatListLine(finding)}\n`);
    }
    return;
  }

  const rawNumber = positional[0];
  if (!rawNumber || !/^\d+$/.test(rawNumber)) {
    process.stderr.write(
      'Usage: anvil feedback <number> [path] [--why "reason"]  (run `anvil feedback --list` to see numbers)\n'
    );
    process.exitCode = 1;
    return;
  }
  const index = Number(rawNumber);
  const targetPath = path.resolve(positional[1] ?? ".");
  const record = await readLastGateRecord(targetPath);
  if (!record) {
    process.stderr.write("No gate result yet. Run `anvil gate` first.\n");
    process.exitCode = 1;
    return;
  }
  if (!Number.isInteger(index) || index < 1 || index > record.findings.length) {
    process.stderr.write(
      `Invalid finding number: ${rawNumber}. Valid range is 1..${record.findings.length} (run \`anvil feedback --list\`).\n`
    );
    process.exitCode = 1;
    return;
  }

  const finding = record.findings[index - 1]!;
  const rule = finding.ruleId || finding.id || "UNKNOWN";
  const anvilVersion = record.anvilVersion || resolveAnvilVersion();
  const osInfo = `${process.platform} ${os.release()} (Node ${process.version})`;
  const language = inferLanguage(finding.file);
  const location = summarizeLocation(finding.file, includePath);

  const fields: Record<string, string> = {
    rule,
    severity: finding.severity,
    confidence: finding.confidence || "medium",
    language,
    location,
    anvil_version: anvilVersion,
    os: osInfo,
    ...(why ? { why } : {}),
  };

  const url = buildIssueUrl(fields);

  if (isJson) {
    process.stdout.write(cliJson("feedback", { url, fields }) + "\n");
    return;
  }

  process.stdout.write(
    [
      "What will be sent (nothing is sent until you submit the form in your browser):",
      `  rule: ${fields.rule}  severity: ${fields.severity}  confidence: ${fields.confidence}  language: ${fields.language}  location: ${fields.location}  anvil: ${fields.anvil_version}  os: ${fields.os}`,
      "Open this link to file it:",
      `  ${url}`,
      "Optional: paste the flagged line (remove anything secret) into the form.",
      "",
    ].join("\n")
  );
}
