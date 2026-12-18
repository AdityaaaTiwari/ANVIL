import { cliJson } from "./cli-json.js";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { listLearnedSkills, recheckLearnedSkills, saveLearnedSkill } from "../core/verified-learn.js";

const USAGE =
  "Usage: anvil learn --title TEXT --problem TEXT --fix TEXT --verify CMD [--evidence PATH] [path]\n" +
  "       anvil learn --list [path]\n" +
  "       anvil learn --recheck [name] [path]\n\n" +
  "Save a workspace skill after running a verification command in the project.\n\n" +
  "Options:\n" +
  "  --timeout SECONDS  Verification timeout (default: 600 seconds).\n" +
  "  --evidence PATH    Record a project-relative evidence file. May be repeated.\n" +
  "  --unverified       Save the skill marked unverified, even if the check fails.\n" +
  "  --update           Replace a skill with the same name.\n" +
  "  --force            Allow a description similar to a differently named skill.\n" +
  "  --json             Print a machine-readable result.";

export async function runLearn(_command: string, args: string[]): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(USAGE + "\n");
    return;
  }
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        title: { type: "string" },
        problem: { type: "string" },
        fix: { type: "string" },
        verify: { type: "string" },
        evidence: { type: "string", multiple: true },
        timeout: { type: "string" },
        list: { type: "boolean" },
        recheck: { type: "boolean" },
        unverified: { type: "boolean" },
        update: { type: "boolean" },
        force: { type: "boolean" },
        json: { type: "boolean" },
      },
    });
    const output = (result: unknown, text: string) => {
      process.stdout.write((values.json ? cliJson("learn", result) : text) + "\n");
    };
    if (values.list && values.recheck) throw new Error("Choose either --list or --recheck.");
    if (positionals.length > (values.recheck ? 2 : 1)) throw new Error("Too many positional arguments.");
    if (
      (values.list || values.recheck) &&
      (values.title !== undefined ||
        values.problem !== undefined ||
        values.fix !== undefined ||
        values.verify !== undefined ||
        values.evidence !== undefined ||
        values.unverified ||
        values.update ||
        values.force)
    )
      throw new Error("Save options cannot be used with --list or --recheck.");
    if (values.list && values.timeout !== undefined) throw new Error("--timeout requires a check to run.");
    const timeoutMs = Number(values.timeout ?? "600") * 1000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
      throw new Error("--timeout must be a positive number of seconds, with at most millisecond precision.");
    }
    let [project, second] = positionals;
    let name: string | undefined;
    if (values.recheck && project) {
      const bareName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(project);
      const isProject =
        bareName &&
        !second &&
        (await stat(project).then(
          (info) => info.isDirectory(),
          () => false
        ));
      if (second || (bareName && !isProject)) {
        name = project;
        project = second;
      }
    }
    const root = await realpath(path.resolve(project ?? "."));
    if (!(await stat(root)).isDirectory()) throw new Error("Expected a project directory.");
    if (values.list) {
      const skills = await listLearnedSkills(root);
      output(
        skills,
        skills.map((skill) => skill.name + "  " + (skill.verified ? "verified" : "unverified")).join("\n") ||
          "No learned skills."
      );
    } else if (values.recheck) {
      const results = await recheckLearnedSkills(root, name, timeoutMs, (skill, command) =>
        process.stderr.write("Running check for " + skill + ": " + command + "\n")
      );
      output(
        results,
        results
          .map(({ skill, verification }) => {
            if (!verification) return skill.name + "  skipped (no verify command)";
            if (verification.passed) return skill.name + "  verified";
            const reason = verification.timedOut ? "verification timed out" : "verification failed";
            return [skill.name + "  stale (" + reason + ")", verification.outputTail].filter(Boolean).join("\n");
          })
          .join("\n") || "No learned skills."
      );
      if (results.some(({ verification }) => verification && !verification.passed)) process.exitCode = 1;
    } else {
      if (!values.title || !values.problem || !values.fix || !values.verify) {
        throw new Error("--title, --problem, --fix, and --verify are required.");
      }
      const result = await saveLearnedSkill(root, {
        title: values.title,
        problem: values.problem,
        fix: values.fix,
        verify: values.verify,
        evidence: values.evidence ?? [],
        timeoutMs,
        unverified: values.unverified ?? false,
        update: values.update ?? false,
        force: values.force ?? false,
      });
      const { verification } = result;
      if (result.saved) {
        output(result, (result.skill.verified ? "Verified" : "UNVERIFIED") + " skill saved to " + result.file);
      } else {
        output(
          result,
          [
            (verification.timedOut ? "Verification timed out" : "Verification failed") + ". No skill saved.",
            verification.outputTail,
          ]
            .filter(Boolean)
            .join("\n")
        );
        process.exitCode = 1;
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Argument parser diagnostics can contain a raw user argument.
    const safeMessage =
      error instanceof TypeError && "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS")
        ? "Invalid arguments. See anvil learn --help."
        : message;
    if (args.includes("--json")) process.stdout.write(cliJson("learn", { error: safeMessage }) + "\n");
    else process.stderr.write("anvil learn failed: " + safeMessage + "\n");
    process.exitCode = 1;
  }
}
