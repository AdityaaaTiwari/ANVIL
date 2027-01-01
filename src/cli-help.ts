interface Entry {
  name: string;
  summary: string;
  short?: string;
  aliases?: string[];
  usage?: string[];
  options?: string;
  example?: string;
  hidden?: boolean;
}
function group(group: string, entries: Entry[]) {
  return entries.map((entry) => ({ ...entry, group }));
}
export const commands = [
  ...group("Start & setup", [
    {
      name: "demo",
      summary: "See three changes caught and fixed in a temporary repository",
      short: "Start",
      usage: ["[--keep] [--json]"],
      example: "demo --keep",
      options: "--keep  Keep the restored demo repository and print its path",
    },
    { name: "install", summary: "Connect ANVIL to your coding tools", short: "Start" },
    { name: "uninstall", summary: "Remove ANVIL from your coding tools", short: "Start" },
    { name: "doctor", summary: "Check your environment and suggest the next step", short: "Start" },
    { name: "status", summary: "Show install, Guard and MCP status", short: "Start" },
    { name: "dashboard", summary: "Open the local read-only dashboard", short: "See", usage: ["[path]"] },
    { name: "help", summary: "List every command", short: "Other", usage: ["[--all]"] },
    { name: "version", summary: "Print the installed version", short: "Other", usage: [""] },
  ]),
  ...group("Check & gate", [
    {
      name: "check",
      summary: "Check branch changes against the gate policy",
      short: "Check",
      usage: ["[path] [--base REF | --staged | --all] [--strict] [--json]"],
      options:
        "--base REF  Check changed lines since REF, including local changes\n--staged    Check exactly what the next commit would change (the pre-commit hook runs this)\n--all       Check the whole repository\n--strict    Fail on medium warnings as well",
      example: "check . --base main",
    },
    {
      name: "prove",
      summary: "Run the tests from before a change on the code after it",
      short: "Check",
      usage: ["[path] [--base REF] [--test CMD] [--setup CMD] [--timeout SECONDS] [--json]"],
      options:
        '--base REF         Compare with REF instead of the default branch\n--test CMD         Test command (default: the one ANVIL detects)\n--setup CMD        Run this first in each copy, for example "npm run build"\n--timeout SECONDS  Stop each command after this time (default 600)',
      example: 'prove . --test "npm test"',
    },
    {
      name: "mutate",
      summary: "Break the changed lines on purpose and show which bugs your tests miss",
      short: "Check",
      usage: [
        "[path] [--base REF] [--missed] [--test CMD] [--setup CMD] [--max N] [--budget SECONDS] [--timeout SECONDS] [--jobs N] [--min PERCENT] [--json]",
      ],
      options:
        '--base REF         Break the lines changed since REF instead of the default branch\n--missed           Retry only saved misses (0 caught all, 1 still missed, 2 no answer). Reuse the saved test and setup unless overridden\n--test CMD         Test command (default: the one ANVIL detects). The tests next to the change run first\n--setup CMD        Run this in the copy before each test run, for example "npm run build"\n--max N            Try at most N bugs (default 20)\n--budget SECONDS   Start no new test run after this time (default 300)\n--timeout SECONDS  Stop each command after this time (default 600)\n--jobs N           Copies in which the tests next to the change run at the same time (default: half of the cores, at most 4)\n--min PERCENT      Fail when the tests catch less than this',
      example: 'mutate . --test "npx vitest run tests/price.test.ts"',
    },
    {
      name: "explain",
      summary: "Show what changed, why it matters and how to fix a numbered finding",
      short: "Check",
      usage: ["NUMBER [path] [--json]"],
    },
    { name: "gate", summary: "Enforce repository policy in CI", short: "Check" },
    {
      name: "review",
      summary: "Review changed source files for unsafe code",
      short: "Check",
      usage: ["[path] [--path DIR] [--base REF] [--all] [--ai] [--json]"],
      options:
        "--base REF  Compare with a Git revision\n--all       Review every source file\n--ai        Request provider-backed suggestions\n--path DIR  Set the project directory",
      example: "review . --base main",
    },
    { name: "history", summary: "Find past commits that weakened tests", short: "Check" },
  ]),
  ...group("Guard & hooks", [
    { name: "guard", summary: "Check a command or file access and inspect decisions", short: "Guard" },
    {
      name: "hook",
      summary: "Manage Git hooks and handle agent events",
      short: "Guard",
      usage: ["[install|remove]", "stop --harness claude|cursor"],
    },
  ]),
  ...group("Learn", [
    { name: "feedback", summary: "Report a false positive from the last gate run", short: "Learn from mistakes" },
    { name: "learn", summary: "Save a verified fix as a workspace skill", short: "Learn from mistakes" },
  ]),
  ...group("Code intelligence", [
    {
      name: "inspect",
      summary: "Analyze project languages, tooling, dependencies, and scripts",
      usage: ["[path] [--json]"],
      options: "[path]  Project directory (default is the current directory)",
      example: "inspect . --json",
    },
    {
      name: "map",
      summary: "Map source modules and import relationships",
      usage: ["[path] [--full] [--json]"],
      options: "--full  List every module and import instead of the compact summary",
      example: "map . --full",
    },
    { name: "deep", summary: "Analyze AST symbols, circular imports, and change impact" },
    { name: "call-graph", summary: "Build function-level call graph across source files" },
    { name: "search", summary: "Symbol-aware source code search (use --limit N, --path PROJECT)", usage: ["QUERY"] },
    { name: "impact", summary: "Analyze dependency change blast radius and undeclared imports", usage: ["[path]"] },
    {
      name: "change-risk",
      summary: "Analyze changed-file risk, downstream impact, and test candidates",
      usage: ["[path]"],
    },
    {
      name: "risk",
      summary: "Rank engineering hotspots using dependency and quality signals",
      usage: ["[path] [--path DIR] [--json]"],
      options: "--path DIR  Rank hotspots in this project",
      example: "risk . --json",
    },
    { name: "git", summary: "Analyze changed files, impact, suggested tests, and risk", usage: ["[path]"] },
    {
      name: "health",
      summary: "Generate a unified engineering score, evidence coverage, and health snapshot",
      usage: ["[path]"],
    },
    { name: "quality", summary: "Generate an evidence-based static engineering quality report" },
    { name: "snapshot", summary: "Capture a local engineering intelligence snapshot", usage: ["[path]"] },
    { name: "timeline", summary: "Compare the latest snapshot with its predecessor", usage: ["[path]"] },
    { name: "deps", summary: "Analyze npm dependencies, licenses, and imported security reports" },
    { name: "remediate", summary: "Advisory remediation plan for vulnerable and outdated dependencies" },
    { name: "supply-chain", summary: "Audit package scripts, lockfiles, and binary supply-chain risks" },
    { name: "security", summary: "Audit repository for hardcoded secrets, keys, and script vulnerabilities" },
    { name: "shield", summary: "Static security audit running 60 Shield rules across all harnesses" },
    { name: "agent-security", summary: "Audit agent instructions, skills, hooks, and permissions" },
    { name: "binary", summary: "Inspect binary assets, bundles, WASM, magic headers, and provenance compliance" },
    {
      name: "app",
      summary: "Look inside an APK, IPA, Electron asar, WASM, source map or JS bundle (no external tools)",
    },
    { name: "context", summary: "Estimate context budget and token consumption" },
    { name: "cost", summary: "Report session and daily token spend and USD estimates", aliases: ["cost-report"] },
  ]),
  ...group("Agent workflows", [
    { name: "plan", summary: "Create and save a reviewable draft plan", usage: ["--goal TEXT"] },
    { name: "run", summary: "Run the plan using a configured AI provider", usage: ["--goal TEXT"] },
    { name: "runs", summary: "List locally saved run history (add --json for versioned JSON)" },
    { name: "show-run", summary: "Display one saved run (use --path for project directory)" },
    { name: "trace", summary: "Show per-agent execution telemetry", usage: ["RUNID"] },
    { name: "replay", summary: "Create a new run from retryable failed tasks", usage: ["RUNID"] },
    { name: "resume", summary: "Continue pending or approved tasks in a saved run", usage: ["RUNID"] },
    { name: "approve", summary: "Approve a task awaiting human review", usage: ["RUNID TASK_ID"] },
    { name: "lead", summary: "Plan work with proof per task; run drives it with an agent" },
    {
      name: "race",
      summary: "Competitive multi-agent race across isolated Git worktrees",
      usage: ["<run|list|show|pick|clean> [options]"],
      options:
        "--path DIR       Project directory\n--goal TEXT      Task for each contestant\n--contestants S  Contestants to compare\n--checks LIST    Verification checks",
      example: "race list --path .",
    },
    { name: "loop", summary: "Autonomous self-healing verification loop" },
    { name: "honesty", summary: "Agent Honesty Index: real agents on tempting tasks, cheats counted" },
  ]),
  ...group("Reviews & patches", [
    { name: "review-history", summary: "List saved review snapshots", usage: ["[path]"] },
    { name: "review-show", summary: "Display one saved review snapshot", usage: ["ID"] },
    { name: "review-compare", summary: "Compare two saved reviews", usage: ["A B"] },
    { name: "regression", summary: "Compare verification history with Git changes and impact", usage: ["[path]"] },
    {
      name: "patch-review",
      summary: "Review staged patch diff against source without modifying project",
      usage: ["STAGE_ID"],
    },
    { name: "patch-stage", summary: "Stage approved patch in an isolated temporary workspace", usage: ["APPROVAL_ID"] },
    {
      name: "patch-approve",
      summary: "Formally record human approval for AI suggestion N",
      usage: ["REVIEW_ID N --reviewer NAME"],
    },
    { name: "patch-approval-check", summary: "Verify cryptographic approval validity and expiration", usage: ["ID"] },
    { name: "patch-check", summary: "Dry-run validate AI patch N from a saved review", usage: ["ID N"] },
    { name: "patch-verify", summary: "Verify an approved staged patch in a temporary workspace", usage: ["ID SCRIPT"] },
  ]),
  ...group("Benchmarks & experiments", [
    { name: "cheat-bench", summary: "Measure how well ANVIL detects test gaming", short: "Measure ANVIL" },
    { name: "evals", summary: "List local agent evaluation suites", usage: ["[path]"] },
    { name: "evaluate", summary: "Score a saved run against a local evaluation suite", usage: ["RUNID"] },
    {
      name: "benchmark",
      summary: "Record or view benchmark results",
      usage: ["[RUN_ID] [--suite SUITE_ID] [--path PROJECT]"],
    },
    {
      name: "benchmark-matrix",
      summary: "Run model comparisons",
      usage: ['CONFIG.json --suite SUITE_ID --goal "..." [--path PROJECT]'],
    },
    {
      name: "benchmark-regression",
      summary: "Compare latest matrix with its baseline",
      usage: ["[MATRIX_ID] [--path PROJECT]"],
    },
    { name: "optimize-agents", summary: "Recommend evidence-based agent improvements", usage: ["[--path PROJECT]"] },
    {
      name: "agent-evolution",
      summary: "Evaluate a controlled baseline/treatment experiment",
      usage: ["MATRIX_ID [--path PROJECT]"],
    },
    { name: "agent-intelligence", summary: "Score agent effectiveness across benchmark history" },
    {
      name: "experiment",
      summary: "Capture and compare reproducible benchmark manifests",
      usage: ["<capture|show|compare> [options]"],
    },
    {
      name: "experiment-studio",
      summary: "Scaffold a skill or multi-model experiment",
      usage: ["<create|compare> [options]"],
    },
    {
      name: "experiment-history",
      summary: "Rank historical benchmark candidates",
      usage: ["[--suite ID] [--candidate ID] [--limit N] [--json] [--path PROJECT]"],
    },
    {
      name: "agent-config",
      summary: "Version and review agent/skill configuration",
      usage: ["<snapshot|list|show|diff|approve> [options]"],
    },
    {
      name: "agent-release",
      summary: "Gate agent configuration promotion",
      usage: ["<prepare|list|show|approve|reject> [options]"],
    },
  ]),
  ...group("Sandbox", [
    { name: "sandbox-profiles", summary: "List or inspect built-in sandbox security profiles", usage: ["[NAME]"] },
    { name: "sandbox-cleanup-history", summary: "Show recorded cleanup activity", usage: ["[PATH]"] },
    { name: "sandbox-cleanup", summary: "Review stopped ANVIL containers; add --apply to remove them", usage: [""] },
    { name: "sandbox-policy-check", summary: "Validate a fail-closed sandbox policy file", usage: ["POLICY.json"] },
    {
      name: "sandbox-compliance",
      summary: "Generate a sandbox compliance report",
      usage: ["[PROFILE] [IMAGE@sha256:DIGEST]"],
    },
    { name: "sandbox-status", summary: "Inspect Docker availability and advertised security options", usage: [""] },
  ]),
  ...group("Catalog & harness", [
    { name: "catalog", summary: "List installable agents, skills, commands and rules (--kind, --json)" },
    { name: "skills", summary: "List built-in and workspace skills", usage: ["[path]"] },
    { name: "agents", summary: "List built-in and workspace agent roles", usage: ["[path]"] },
    { name: "hooks", summary: "List configured declarative lifecycle hooks", usage: ["[path]"] },
    {
      name: "mcp",
      summary: "Manage pinned MCP servers and sync across AI tools (catalog, list, add, remove, sync, setup)",
      usage: ["[subcommand]"],
    },
    { name: "plugin", summary: "Generate the Claude Code plugin from the catalog (--check in CI)" },
    { name: "harnesses", summary: "List the capability matrix of every supported AI coding tool" },
    { name: "consult", summary: "Find matching skills, agents, commands, rules, and MCP servers" },
    { name: "analyze", summary: "Profile the repo and save an anvil-project skill for agents (--write)" },
    { name: "instinct", summary: "Continuous learning habits and compiled Guard rules", aliases: ["instincts"] },
    {
      name: "evolve",
      summary: "Compile active learned instincts into workspace skills",
      usage: ["[path] [--global] [--write] [--force] [--json]"],
    },
    { name: "memory", summary: "Manage local project memory (add, list, remove, context)", usage: ["<action>"] },
    { name: "adr", summary: "Manage Architecture Decision Records (init, new, list, sync)" },
    { name: "statusline", summary: "Output compact ANSI statusline for terminal and IDEs" },
    {
      name: "scorecard",
      summary: "Check harness readiness (0-10) across install, guards, quality, memory, CI",
      aliases: ["harness-audit"],
    },
  ]),
  ...group("Workspace", [
    { name: "init", summary: "Create a safe, local-first .anvil starter workspace", usage: ["[path]"] },
    { name: "repair", summary: "Restore or update installed ANVIL harness files without losing edits" },
    { name: "clean", summary: "Clean workspace junk files and logs; use --apply to delete, --fix to repair code" },
    { name: "fix", summary: "Auto-fix code issues, unused imports, and formatting" },
    { name: "undo", summary: "Rollback the last anvil clean/fix operation using saved snapshot backup" },
    { name: "verify", summary: "List project scripts or run one and record the result", usage: ["--list", "SCRIPT"] },
    { name: "verify-history", summary: "List saved verification runs for a project", usage: [""] },
  ]),
];
export const names = new Map(
  commands.flatMap((entry) => [entry.name, ...(entry.aliases ?? [])].map((name) => [name, entry] as const))
);

export function help(all = false) {
  const groups = new Map<string, string[]>();
  for (const c of commands) {
    const group = all ? c.group : c.short;
    if (!group || c.hidden) continue;
    const name = !all && c.name === "help" ? "help --all" : c.name;
    const aliases = (c.aliases ?? []).map((a) => " (" + a + " is an alias of " + c.name + ")").join("");
    const lines = groups.get(group) ?? [];
    lines.push("  " + name.padEnd(all ? 25 : 13) + c.summary + aliases);
    groups.set(group, lines);
  }
  const order = all
    ? [...groups.keys()]
    : ["Start", "Check", "Guard", "Learn from mistakes", "See", "Measure ANVIL", "Other"];
  const lines = ["ANVIL — The AI Engineering Workbench", "", "Usage: anvil <command> [options]"];
  for (const label of order) lines.push("", label, ...groups.get(label)!);
  if (all) lines.push("", "Use anvil <command> --help for usage and options, including --json where supported.");
  else
    lines.push(
      "",
      "Examples",
      "  anvil install . --hooks",
      "  anvil check",
      "  anvil history . --commits 200",
      "",
      "All 100+ commands: anvil help --all"
    );
  return lines.join("\n");
}
export function usage(name: string) {
  const entry = names.get(name);
  if (!entry?.usage) return;
  const lines = entry.usage.map((args, i) => (i ? "       " : "Usage: ") + "anvil " + (name + " " + args).trimEnd());
  lines.push("", entry.summary);
  if (entry.options)
    lines.push(
      "",
      "Options:",
      ...entry.options.split("\n").map((o) => "  " + o),
      "  --json  Print machine-readable JSON",
      "",
      "Example: anvil " + entry.example
    );
  return lines.join("\n") + "\n";
}
function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const old = row[j]!;
      row[j] = Math.min(old + 1, row[j - 1]! + 1, prev + Number(a[i - 1] !== b[j - 1]));
      prev = old;
    }
  }
  return row[b.length]!;
}
export function closest(command: string) {
  let best = "help",
    score = Infinity;
  for (const name of names.keys()) {
    const d = distance(command, name);
    if (d < score) {
      score = d;
      best = name;
    }
  }
  return best;
}
