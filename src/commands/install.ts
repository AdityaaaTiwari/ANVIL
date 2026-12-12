import os from "node:os";
import path from "node:path";
import { resolveMcpServerScript } from "../core/mcp-setup.js";
import {
  applyHarnessPlan,
  DEFAULT_TARGETS,
  detectHarnessTargets,
  formatHarnessPlan,
  formatInstallResult,
  formatUninstallResult,
  HARNESS_LABELS,
  HARNESS_TARGETS,
  anvilCommandBase,
  installHarness,
  loadInstallState,
  parseProfile,
  parseTargets,
  planHarnessInstall,
  uninstallHarness,
  type HarnessTarget,
  type ServerMode,
} from "../core/harness-installer.js";
import { findPositionalArgs, resolvePackageVersion } from "./shared.js";

const USAGE = `Usage: anvil install [path] [options]
       anvil repair [path] [options]
       anvil uninstall [path] [options]

Connect ANVIL to your AI coding tools in one step: registers the ANVIL MCP
server in each tool's config, installs agents/skills/commands/rules when
--profile or --with is used, and adds an ANVIL section to AGENTS.md.

Options:
  --target LIST      Comma-separated tools, "default" or "all".
                     ${HARNESS_TARGETS.join(", ")}
                     Without --target: ${DEFAULT_TARGETS.join(", ")},
                     plus any other tool the project already uses (for example .qwen/ or .kiro/).
                     "all" covers every tool except claude-desktop.
  --profile LEVEL    Install catalog harness pack: minimal | standard | full
                     minimal and standard add framework, database and infrastructure
                     skills only for the stack detected in the project; full adds all.
  --with LIST        Also install catalog extras (e.g. skill:e2e-testing,agent:architect)
  --server MODE      How tools start ANVIL:
                       npx     npx -y anvil-engineering-workbench mcp start (default, nothing to install)
                       global  anvil mcp start (after npm install -g anvil-engineering-workbench)
                       local   node <this checkout>/dist/mcp/server.js
  --hooks            Also add stop/guard hooks to Claude Code, Cursor, Codex and Gemini
  --statusline       Add ANVIL status line to Claude Code settings (with --hooks)
  --force            Overwrite conflicting files during catalog install/repair
  --catalog-only     Only install/repair catalog files (skip MCP config files)
  --no-instructions  Do not touch AGENTS.md / CLAUDE.md / GEMINI.md.
  --dry-run          Show what would change without writing anything.
  --json             Print the plan as JSON.

Project files (.mcp.json, .cursor/, .vscode/, .agents/, .gemini/, opencode.json)
are written in [path]. Codex, Windsurf and Claude Desktop use a config file in
your home directory. Existing settings are kept; only the "anvil" entry changes.

Tools:
${HARNESS_TARGETS.map((t) => `  ${t.padEnd(15)} ${HARNESS_LABELS[t]}`).join("\n")}`;

export async function runInstall(command: string, rest: string[]): Promise<void> {
  if (rest.includes("--help") || rest.includes("-h")) {
    process.stdout.write(USAGE + "\n");
    return;
  }
  const remove = command === "uninstall";
  const isRepair = command === "repair";
  const option = (name: string) => {
    const index = rest.indexOf(name);
    return index >= 0 ? rest[index + 1] : undefined;
  };
  const valueFlags = new Set(["--target", "--targets", "--server", "--profile", "--with"]);
  const positional = findPositionalArgs(rest, valueFlags);
  const project = path.resolve(positional[0] ?? ".");
  const dryRun = rest.includes("--dry-run");
  const json = rest.includes("--json");
  const force = rest.includes("--force");
  const catalogOnly = rest.includes("--catalog-only");
  const profileArg = option("--profile");
  const withArg = option("--with");
  const targetArg = option("--target") ?? option("--targets");
  try {
    const server = (option("--server") ?? "npx") as ServerMode;
    if (!["npx", "global", "local"].includes(server))
      throw new Error(`--server must be npx, global or local (got "${server}").`);
    // No --target: the common defaults plus any opt-in harness the project already uses (.qwen/, .kiro/, …).
    const targets = targetArg
      ? parseTargets(targetArg)
      : [...new Set([...parseTargets(undefined), ...(await detectHarnessTargets(project))])];

    const hasHooks = rest.includes("--hooks");
    const wantCatalog = isRepair || profileArg !== undefined || withArg !== undefined;
    const prior = await loadInstallState(project).catch(() => undefined);

    if (remove) {
      const harnessUninstall = await uninstallHarness({ projectPath: project, dryRun, force });
      if (harnessUninstall.installed && !json) {
        process.stdout.write(formatUninstallResult(harnessUninstall) + "\n\n");
      }
      const mcpTargets = targetArg ? targets : [...new Set([...targets, ...(prior?.targets ?? [])])];
      const plans = await planHarnessInstall(
        {
          projectPath: project,
          targets: mcpTargets,
          server,
          localServerScript: resolveMcpServerScript(),
          instructions: !rest.includes("--no-instructions"),
          hooks: false,
          ...(process.env.APPDATA ? { appData: process.env.APPDATA } : {}),
        },
        true
      );
      if (!dryRun) await applyHarnessPlan(plans);
      if (json) {
        process.stdout.write(
          JSON.stringify(
            {
              project,
              dryRun,
              remove,
              ...(harnessUninstall.installed ? { harness: harnessUninstall } : {}),
              plans: plans.map(({ content: _content, pruneRoot: _pruneRoot, ...plan }) => plan),
            },
            null,
            2
          ) + "\n"
        );
        return;
      }
      process.stdout.write(
        `Removing ANVIL from AI tools${dryRun ? " (dry run, nothing written)" : ""}\nProject: ${project}\n\n`
      );
      process.stdout.write(formatHarnessPlan(plans, project, os.homedir(), dryRun) + "\n\n");
      if (plans.some((plan) => plan.action === "skip")) process.exitCode = 1;
      return;
    }

    const hasCatalogState = Boolean(prior && !prior.hooksOnly);
    let skipBlockFiles: string[] = hasCatalogState && prior ? prior.blocks.map((block) => block.path) : [];

    if (wantCatalog || hasHooks) {
      const hooksOnly = !wantCatalog && !hasCatalogState;
      const catalogTargets: HarnessTarget[] = targetArg
        ? targets
        : prior?.targets?.length && !prior.hooksOnly
          ? (prior.targets as HarnessTarget[])
          : targets;
      const profile = parseProfile(profileArg ?? prior?.profile);
      const extras = [
        ...(prior?.extras ?? []),
        ...(withArg
          ? withArg
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : []),
      ];
      const catalogHooks = hasHooks || Boolean(prior?.settings) || Boolean(prior?.nativeHooks?.length);
      const harnessResult = await installHarness({
        projectPath: project,
        targets: catalogTargets,
        profile,
        extras,
        hooks: catalogHooks,
        hooksOnly,
        statusLine: rest.includes("--statusline"),
        hookCommand: anvilCommandBase({ server: server as ServerMode, localServerScript: resolveMcpServerScript() }),
        anvilVersion: resolvePackageVersion(),
        dryRun,
        force,
      });
      skipBlockFiles = harnessResult.plan.blocks.map((block) => block.path);

      if (catalogOnly || isRepair) {
        if (json) {
          process.stdout.write(JSON.stringify(harnessResult, null, 2) + "\n");
        } else {
          process.stdout.write(formatInstallResult(harnessResult) + "\n");
        }
        return;
      }
      if (!json) {
        process.stdout.write(formatInstallResult(harnessResult) + "\n\n");
      }
    }

    const plans = await planHarnessInstall(
      {
        projectPath: project,
        targets,
        server,
        localServerScript: resolveMcpServerScript(),
        instructions: !rest.includes("--no-instructions"),
        hooks: false,
        skipBlockFiles,
        ...(process.env.APPDATA ? { appData: process.env.APPDATA } : {}),
      },
      false
    );
    if (!dryRun) await applyHarnessPlan(plans);
    if (json) {
      process.stdout.write(
        JSON.stringify(
          {
            project,
            dryRun,
            remove,
            plans: plans.map(({ content: _content, pruneRoot: _pruneRoot, ...plan }) => plan),
          },
          null,
          2
        ) + "\n"
      );
      return;
    }
    process.stdout.write(
      `Connecting ANVIL to AI tools${dryRun ? " (dry run, nothing written)" : ""}\nProject: ${project}\n\n`
    );
    process.stdout.write(formatHarnessPlan(plans, project, os.homedir(), dryRun) + "\n\n");
    if (plans.some((plan) => plan.action === "skip")) process.exitCode = 1;
    if (dryRun) return;
    process.stdout.write(
      [
        "Next steps:",
        "  1. Restart (or reload) your AI tools so they pick up the new MCP server.",
        '  2. Ask your agent: "Use the ANVIL tools to map this project\'s architecture."',
        "  3. Before merging, run: anvil gate .",
        "",
        ...absolutePathNote(targets),
      ].join("\n")
    );
  } catch (error) {
    process.stderr.write(
      `ANVIL could not ${remove ? "uninstall" : "install"}: ${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
}

/** Some tools only accept absolute paths in their MCP config; warn only about the ones installed. */
function absolutePathNote(targets: readonly HarnessTarget[]): string[] {
  const notes: string[] = [];
  if (targets.includes("antigravity")) {
    notes.push(
      "Note: .agents/mcp_config.json contains a machine-specific path; add it to .gitignore if you don't want it committed."
    );
  }
  const other: Array<[HarnessTarget, string]> = [
    ["windsurf", "Windsurf"],
    ["claude-desktop", "Claude Desktop"],
  ];
  const hit = other.filter(([target]) => targets.includes(target));
  if (hit.length) {
    const names = hit.map(([, label]) => label);
    const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
    notes.push(`${list} config${hit.length > 1 ? "s contain" : " contains"} this project's absolute path.`);
  }
  return notes.length ? [...notes, ""] : [];
}
