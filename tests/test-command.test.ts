import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runGate } from "../src/commands/gate.js";
import { runLead } from "../src/commands/lead.js";
import { runLoopCommand } from "../src/commands/loop.js";
import { evaluateGate } from "../src/core/policy-engine.js";
import { formatProjectReport, inspectProject } from "../src/core/project-inspector.js";
import { detectTestCommands } from "../src/core/test-command.js";

const tempDirs: string[] = [];

async function makeTempRepo(prefix = "anvil-tcmd-"): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  const real = await realpath(dir);
  tempDirs.push(real);
  return real;
}

afterEach(async () => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

describe("detectTestCommands", () => {
  it("detects Node package managers by lockfile and ignores npm-init placeholder", async () => {
    const npmRoot = await makeTempRepo();
    await writeFile(path.join(npmRoot, "package.json"), JSON.stringify({ scripts: { test: "vitest run" } }));
    expect(await detectTestCommands(npmRoot)).toEqual([
      { ecosystem: "node", command: ["npm", "test"], source: "package.json", confidence: "high" },
    ]);

    const pnpmRoot = await makeTempRepo();
    await writeFile(path.join(pnpmRoot, "package.json"), JSON.stringify({ scripts: { test: "vitest" } }));
    await writeFile(path.join(pnpmRoot, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    expect((await detectTestCommands(pnpmRoot))[0]?.command).toEqual(["pnpm", "test"]);

    const yarnRoot = await makeTempRepo();
    await writeFile(path.join(yarnRoot, "package.json"), JSON.stringify({ scripts: { test: "jest" } }));
    await writeFile(path.join(yarnRoot, "yarn.lock"), "");
    expect((await detectTestCommands(yarnRoot))[0]?.command).toEqual(["yarn", "test"]);

    const bunRoot = await makeTempRepo();
    await writeFile(path.join(bunRoot, "package.json"), JSON.stringify({ scripts: { test: "bun test" } }));
    await writeFile(path.join(bunRoot, "bun.lock"), "");
    expect((await detectTestCommands(bunRoot))[0]?.command).toEqual(["bun", "test"]);

    const placeholderRoot = await makeTempRepo();
    await writeFile(
      path.join(placeholderRoot, "package.json"),
      JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } })
    );
    expect(await detectTestCommands(placeholderRoot)).toEqual([]);
  });

  it("detects Python pytest markers in preference order", async () => {
    const pytestIniRoot = await makeTempRepo();
    await writeFile(path.join(pytestIniRoot, "pytest.ini"), "[pytest]\naddopts = -q\n");
    await writeFile(path.join(pytestIniRoot, "pyproject.toml"), "[tool.pytest.ini_options]\n");
    expect(await detectTestCommands(pytestIniRoot)).toEqual([
      { ecosystem: "python", command: ["python", "-m", "pytest"], source: "pytest.ini", confidence: "high" },
    ]);

    const toxRoot = await makeTempRepo();
    await writeFile(path.join(toxRoot, "tox.ini"), "[pytest]\ntestpaths = tests\n");
    expect(await detectTestCommands(toxRoot)).toEqual([
      { ecosystem: "python", command: ["python", "-m", "pytest"], source: "tox.ini", confidence: "high" },
    ]);

    const setupCfgRoot = await makeTempRepo();
    await writeFile(path.join(setupCfgRoot, "setup.cfg"), "[tool:pytest]\naddopts = -ra\n");
    expect(await detectTestCommands(setupCfgRoot)).toEqual([
      { ecosystem: "python", command: ["python", "-m", "pytest"], source: "setup.cfg", confidence: "high" },
    ]);

    const pyprojectDepRoot = await makeTempRepo();
    await writeFile(
      path.join(pyprojectDepRoot, "pyproject.toml"),
      '[project]\nname = "demo"\noptional-dependencies = { dev = ["pytest>=8.0"] }\n'
    );
    expect(await detectTestCommands(pyprojectDepRoot)).toEqual([
      { ecosystem: "python", command: ["python", "-m", "pytest"], source: "pyproject.toml", confidence: "high" },
    ]);

    const conftestRoot = await makeTempRepo();
    await writeFile(path.join(conftestRoot, "conftest.py"), "");
    expect(await detectTestCommands(conftestRoot)).toEqual([
      { ecosystem: "python", command: ["python", "-m", "pytest"], source: "conftest.py", confidence: "medium" },
    ]);

    const testsDirRoot = await makeTempRepo();
    await mkdir(path.join(testsDirRoot, "tests"), { recursive: true });
    await writeFile(path.join(testsDirRoot, "tests", "test_math.py"), "def test_ok(): assert True\n");
    expect(await detectTestCommands(testsDirRoot)).toEqual([
      { ecosystem: "python", command: ["python", "-m", "pytest"], source: "tests/test_math.py", confidence: "medium" },
    ]);
  });

  it("detects Rust, Go, Java, Kotlin, .NET, Ruby, PHP, and Swift ecosystems", async () => {
    const fixtures: Array<{
      files: Record<string, string>;
      expected: { ecosystem: string; command: string[]; source: string };
    }> = [
      {
        files: { "Cargo.toml": '[package]\nname = "app"\nversion = "0.1.0"\n' },
        expected: { ecosystem: "rust", command: ["cargo", "test"], source: "Cargo.toml" },
      },
      {
        files: { "go.mod": "module example.com/app\n\ngo 1.22\n" },
        expected: { ecosystem: "go", command: ["go", "test", "./..."], source: "go.mod" },
      },
      {
        files: { "pom.xml": "<project><artifactId>app</artifactId></project>\n" },
        expected: { ecosystem: "java", command: ["mvn", "test"], source: "pom.xml" },
      },
      {
        files: { "build.gradle": "plugins { id 'java' }\n" },
        expected: { ecosystem: "java", command: ["gradle", "test"], source: "build.gradle" },
      },
      {
        files: { "build.gradle.kts": 'plugins { kotlin("jvm") }\n' },
        expected: { ecosystem: "kotlin", command: ["gradle", "test"], source: "build.gradle.kts" },
      },
      {
        files: { "App.sln": "Microsoft Visual Studio Solution File, Format Version 12.00\n" },
        expected: { ecosystem: "dotnet", command: ["dotnet", "test"], source: "App.sln" },
      },
      {
        files: {
          "tests/App.Tests/App.Tests.csproj":
            '<Project><ItemGroup><PackageReference Include="xunit" Version="2.9.0" /></ItemGroup></Project>\n',
        },
        expected: { ecosystem: "dotnet", command: ["dotnet", "test"], source: "tests/App.Tests/App.Tests.csproj" },
      },
      {
        files: {
          Gemfile: 'source "https://rubygems.org"\ngem "rspec"\n',
          "spec/app_spec.rb": 'RSpec.describe "App" do end\n',
        },
        expected: { ecosystem: "ruby", command: ["bundle", "exec", "rspec"], source: "Gemfile" },
      },
      {
        files: { Rakefile: "require 'rake/testtask'\nRake::TestTask.new(:test)\n" },
        expected: { ecosystem: "ruby", command: ["bundle", "exec", "rake", "test"], source: "Rakefile" },
      },
      {
        files: { "composer.json": JSON.stringify({ scripts: { test: "phpunit" } }) },
        expected: { ecosystem: "php", command: ["composer", "test"], source: "composer.json" },
      },
      {
        files: { "phpunit.xml.dist": "<phpunit/>\n" },
        expected: { ecosystem: "php", command: ["vendor/bin/phpunit"], source: "phpunit.xml.dist" },
      },
      {
        files: { "Package.swift": "// swift-tools-version: 5.9\n" },
        expected: { ecosystem: "swift", command: ["swift", "test"], source: "Package.swift" },
      },
    ];

    for (const fixture of fixtures) {
      const root = await makeTempRepo();
      for (const [rel, content] of Object.entries(fixture.files)) {
        const full = path.join(root, rel);
        await mkdir(path.dirname(full), { recursive: true });
        await writeFile(full, content, "utf8");
      }
      const detected = await detectTestCommands(root);
      expect(detected[0], JSON.stringify(fixture.files)).toMatchObject(fixture.expected);
    }
  });

  it("prefers local wrappers over global tools including Windows wrapper names", async () => {
    const mavenRoot = await makeTempRepo();
    await writeFile(path.join(mavenRoot, "pom.xml"), "<project/>\n");
    await writeFile(path.join(mavenRoot, "mvnw"), "#!/bin/sh\n");
    await writeFile(path.join(mavenRoot, "mvnw.cmd"), "@echo off\n");
    expect((await detectTestCommands(mavenRoot, { platform: "linux" }))[0]?.command).toEqual(["./mvnw", "test"]);
    expect((await detectTestCommands(mavenRoot, { platform: "win32" }))[0]?.command).toEqual(["mvnw.cmd", "test"]);

    const gradleRoot = await makeTempRepo();
    await writeFile(path.join(gradleRoot, "settings.gradle.kts"), 'rootProject.name = "demo"\n');
    await writeFile(path.join(gradleRoot, "gradlew"), "#!/bin/sh\n");
    await writeFile(path.join(gradleRoot, "gradlew.bat"), "@echo off\n");
    expect((await detectTestCommands(gradleRoot, { platform: "linux" }))[0]?.command).toEqual(["./gradlew", "test"]);
    expect((await detectTestCommands(gradleRoot, { platform: "win32" }))[0]?.command).toEqual(["gradlew.bat", "test"]);
  });

  it("returns multiple ecosystems with Node first, and returns [] when nothing matches", async () => {
    const polyRoot = await makeTempRepo();
    await writeFile(path.join(polyRoot, "Cargo.toml"), '[package]\nname = "rust-part"\nversion = "0.1.0"\n');
    await writeFile(path.join(polyRoot, "package.json"), JSON.stringify({ scripts: { test: "vitest run" } }));
    const both = await detectTestCommands(polyRoot);
    expect(both.map((item) => item.ecosystem)).toEqual(["node", "rust"]);

    const emptyRoot = await makeTempRepo();
    await writeFile(path.join(emptyRoot, "README.md"), "# empty\n");
    expect(await detectTestCommands(emptyRoot)).toEqual([]);
  });

  it("skips ignored directories, oversized manifests (>256 KiB), and symlinks escaping root", async () => {
    const ignoredRoot = await makeTempRepo();
    for (const dir of ["node_modules", "vendor", "target", "build", ".venv"]) {
      await mkdir(path.join(ignoredRoot, dir, "sub"), { recursive: true });
      await writeFile(
        path.join(ignoredRoot, dir, "sub", "App.Tests.csproj"),
        '<Project><PackageReference Include="xunit"/></Project>'
      );
    }
    expect(await detectTestCommands(ignoredRoot)).toEqual([]);

    const hugeRoot = await makeTempRepo();
    const hugePadding = "x".repeat(270 * 1024);
    await writeFile(path.join(hugeRoot, "package.json"), `{"scripts":{"test":"vitest"},"pad":"${hugePadding}"}`);
    await writeFile(path.join(hugeRoot, "pyproject.toml"), `# ${hugePadding}\n[tool.pytest.ini_options]\n`);
    expect(await detectTestCommands(hugeRoot)).toEqual([]);

    const symRoot = await makeTempRepo();
    const outsideDir = await makeTempRepo("anvil-outside-");
    await writeFile(path.join(outsideDir, "test_escape.py"), "def test_x(): pass\n");
    await writeFile(path.join(outsideDir, "outside.json"), JSON.stringify({ scripts: { test: "vitest run" } }));
    try {
      await symlink(path.join(outsideDir, "outside.json"), path.join(symRoot, "package.json"));
    } catch {
      // File symlinks on Windows without Developer Mode may fail with EPERM; junction dir test below still exercises escape guard.
    }
    try {
      await symlink(outsideDir, path.join(symRoot, "tests"), process.platform === "win32" ? "junction" : "dir");
    } catch {
      // Ignore if environment forbids all symlinks
    }
    expect(await detectTestCommands(symRoot)).toEqual([]);
  });

  it("integrates with evaluateGate, runGate, inspectProject, lead, and loop without running inferred commands", async () => {
    const mavenRoot = await makeTempRepo();
    await writeFile(path.join(mavenRoot, "pom.xml"), "<project><artifactId>demo</artifactId></project>\n");
    await writeFile(path.join(mavenRoot, "App.java"), "class App {}\n");

    const evaluation = await evaluateGate(mavenRoot);
    expect(evaluation.testsStatus).toBe("not-executed-by-static-gate");
    expect(evaluation.detectedTestCommands).toEqual([
      { ecosystem: "java", command: ["mvn", "test"], source: "pom.xml", confidence: "high" },
    ]);

    const stdout: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      stdout.push(String(chunk));
      return true;
    });
    await runGate("gate", [mavenRoot]);
    const gateText = stdout.join("");
    expect(gateText).toContain("Tests: not run by static gate");
    expect(gateText).toContain("Test command detected: mvn test (pom.xml)");

    const report = await inspectProject(mavenRoot);
    expect(report.packageManagers).toContain("Maven");
    expect(report.testCommands[0]?.command).toEqual(["mvn", "test"]);
    expect(formatProjectReport(report)).toContain("- `mvn test` (java, from `pom.xml`, high confidence)");

    const goRoot = await makeTempRepo();
    await writeFile(path.join(goRoot, "go.mod"), "module example.com/demo\n\ngo 1.22\n");
    await expect(runLoopCommand("loop", ["run", goRoot, "--goal", "Fix bug"])).rejects.toThrow(
      /--check "go test \.\/\.\.\."/
    );

    const leadRoot = await makeTempRepo();
    await writeFile(path.join(leadRoot, "Cargo.toml"), '[package]\nname = "demo"\nversion = "0.1.0"\n');
    const prevCwd = process.cwd();
    try {
      process.chdir(leadRoot);
      stdout.length = 0;
      await runLead("lead", ["init"]);
      const initPlan = await readFile(path.join(leadRoot, ".anvil", "plan.md"), "utf8");
      expect(initPlan).toContain("- check: cargo test");

      await writeFile(
        path.join(leadRoot, ".anvil", "plan.md"),
        "# Goal: Check\n\n## t1: Step\n- files: src/lib.rs\n",
        "utf8"
      );
      stdout.length = 0;
      await runLead("lead", ["check"]);
      expect(stdout.join("")).toContain("Suggested check: `cargo test (from Cargo.toml)`");
    } finally {
      process.chdir(prevCwd);
    }
  });
});
