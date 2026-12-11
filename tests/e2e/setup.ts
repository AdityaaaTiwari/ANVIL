import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { TestProject } from "vitest/node";
import { isolatedEnvironment, removeDirectory, repoRoot, run, successful, temporaryDirectory } from "./support.js";

declare module "vitest" {
  export interface ProvidedContext {
    installedAnvil: string;
  }
}

export async function setup(project: TestProject) {
  const directory = await temporaryDirectory("e2e-package");
  try {
    const env = await isolatedEnvironment(path.join(directory, "home"));
    const npm = process.env.npm_execpath;
    if (!npm) throw new Error("Use npm run test:e2e to make the npm CLI available to package setup.");
    const packageOutput = successful(
      run(process.execPath, [npm, "pack", "--json", "--ignore-scripts", "--pack-destination", directory], repoRoot, env)
    );
    const [{ filename }] = JSON.parse(packageOutput) as [{ filename: string }];
    await writeFile(path.join(directory, "package.json"), '{"name":"anvil-e2e-consumer","private":true}\n');
    successful(
      run(
        process.execPath,
        [
          npm,
          "install",
          "--ignore-scripts",
          "--no-audit",
          "--no-fund",
          "--prefer-offline",
          path.join(directory, filename),
        ],
        directory,
        env,
        150_000
      )
    );
    const modules = path.join(directory, "node_modules");
    const installedPackage = path.join(modules, "anvil-engineering-workbench");
    const metadata = JSON.parse(await readFile(path.join(installedPackage, "package.json"), "utf8"));
    const bin = path.join(installedPackage, metadata.bin.anvil);
    await access(bin);
    await access(path.join(modules, ".bin", process.platform === "win32" ? "anvil.cmd" : "anvil"));
    project.provide("installedAnvil", bin);
    return () => removeDirectory(directory);
  } catch (error) {
    await removeDirectory(directory);
    throw error;
  }
}
