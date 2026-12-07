import { writeFile } from "node:fs/promises";
import path from "node:path";

export async function generateCliReference(): Promise<string> {
  const prevLib = process.env.ANVIL_CLI_LIBRARY;
  process.env.ANVIL_CLI_LIBRARY = "1";
  try {
    const { cliCommandsFromHelp, HELP, runCli } = await import("../src/cli.js");
    const commands = cliCommandsFromHelp().filter((cmd) => cmd !== "help" && cmd !== "version");

    const capture = async (args: string[]): Promise<string> => {
      let stdout = "";
      let stderr = "";
      const origOut = process.stdout.write.bind(process.stdout);
      const origErr = process.stderr.write.bind(process.stderr);
      const prevCode = process.exitCode;
      process.exitCode = undefined;
      process.stdout.write = ((chunk: string | Uint8Array) => {
        stdout += String(chunk);
        return true;
      }) as typeof process.stdout.write;
      process.stderr.write = ((chunk: string | Uint8Array) => {
        stderr += String(chunk);
        return true;
      }) as typeof process.stderr.write;
      try {
        await runCli(args);
        if (process.exitCode && process.exitCode !== 0) {
          throw new Error(`anvil ${args.join(" ")} exited ${process.exitCode}: ${stderr || stdout}`);
        }
        return (stdout || stderr).replace(/\r\n/g, "\n").trimEnd();
      } finally {
        process.stdout.write = origOut;
        process.stderr.write = origErr;
        process.exitCode = prevCode;
      }
    };

    const lines: string[] = [
      "# CLI Reference",
      "",
      "> Generated from `anvil --help` and each command's `--help` output. Run `npm run docs:cli` after changing CLI flags or commands.",
      "",
      "## Command index",
      "",
      "| Command | Help anchor |",
      "| --- | --- |",
      ...commands.map((cmd) => `| \`anvil ${cmd}\` | [\`${cmd}\`](#anvil-${cmd}) |`),
      "",
      "## `anvil --help`",
      "",
      "```text",
      HELP.replace(/\r\n/g, "\n").trimEnd(),
      "```",
      "",
      "## Commands",
      "",
    ];

    for (const cmd of commands) {
      const out = await capture([cmd, "--help"]);
      lines.push(`### \`anvil ${cmd}\``, "", "```text", out, "```", "");
    }

    return `${lines.join("\n").trimEnd()}\n`;
  } finally {
    if (prevLib === undefined) delete process.env.ANVIL_CLI_LIBRARY;
    else process.env.ANVIL_CLI_LIBRARY = prevLib;
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join("scripts", "build-cli-reference.ts"));
if (isEntrypoint) {
  const markdown = await generateCliReference();
  await writeFile(new URL("../docs/cli-reference.md", import.meta.url), markdown, "utf8");
  console.log("Wrote docs/cli-reference.md");
}
