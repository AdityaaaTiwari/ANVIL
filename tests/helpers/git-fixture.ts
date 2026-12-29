import { spawnSync } from "node:child_process";
import path from "node:path";

/** Only for disposable test repositories. Keep the caller's Git index, hooks,
 * signing preferences, templates and global ignore rules out of the fixture. */
export function commitFixture(root: string) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.toUpperCase().startsWith("GIT_")) delete env[name];
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = path.join(root, ".git", "fixture-config");
  env.XDG_CONFIG_HOME = path.join(root, ".git", "fixture-xdg");
  const git = (...args: string[]) => {
    const result = spawnSync(
      "git",
      [
        "-c",
        "user.name=ANVIL Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.autocrlf=false",
        ...args,
      ],
      { cwd: root, env, encoding: "utf8", windowsHide: true, shell: false }
    );
    if (result.error || result.status !== 0) {
      throw new Error(
        [
          "git " + args.join(" ") + " failed in " + root,
          "exit " + result.status + " signal " + (result.signal ?? "none"),
          result.error?.message ?? "",
          "stdout",
          result.stdout || "(empty)",
          "stderr",
          result.stderr || "(empty)",
        ].join("\n")
      );
    }
    return result.stdout;
  };
  git("init", "-q", "-b", "main", "--template=");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  return git;
}
