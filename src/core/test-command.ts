import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { parseJsonText } from "./json-reader.js";
import { isExcludedScanDirectory } from "./workspace-scan-policy.js";

const MAX_MANIFEST_BYTES = 256 * 1024;
const SKIP_SCAN_DIRS = new Set(["target", "bin", "obj", ".gradle", ".mvn"]);

export type TestEcosystem = "node" | "python" | "rust" | "go" | "java" | "kotlin" | "dotnet" | "ruby" | "php" | "swift";

export interface DetectedTestCommand {
  ecosystem: TestEcosystem;
  command: string[];
  source: string;
  confidence: "high" | "medium";
}

export interface DetectTestCommandOptions {
  /** Overrides `process.platform` when selecting OS-specific wrapper names (for cross-platform tests). */
  platform?: NodeJS.Platform | undefined;
}

function isInsideRealRoot(rootReal: string, candidateReal: string): boolean {
  const rel = path.relative(rootReal, candidateReal);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

async function resolveContainedEntry(
  rootReal: string,
  relPath: string
): Promise<{ fullPath: string; size: number; isFile: boolean; isDirectory: boolean } | null> {
  const fullPath = path.resolve(rootReal, relPath);
  const rel = path.relative(rootReal, fullPath);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  try {
    const info = await lstat(fullPath);
    if (info.isSymbolicLink()) {
      const targetReal = await realpath(fullPath);
      if (!isInsideRealRoot(rootReal, targetReal)) return null;
      const targetInfo = await lstat(targetReal);
      return {
        fullPath: targetReal,
        size: targetInfo.size,
        isFile: targetInfo.isFile(),
        isDirectory: targetInfo.isDirectory(),
      };
    }
    return {
      fullPath,
      size: info.size,
      isFile: info.isFile(),
      isDirectory: info.isDirectory(),
    };
  } catch {
    return null;
  }
}

async function safeIsFile(rootReal: string, relPath: string): Promise<boolean> {
  const entry = await resolveContainedEntry(rootReal, relPath);
  return Boolean(entry?.isFile);
}

async function safeIsDir(rootReal: string, relPath: string): Promise<boolean> {
  const entry = await resolveContainedEntry(rootReal, relPath);
  return Boolean(entry?.isDirectory);
}

async function safeReadText(rootReal: string, relPath: string): Promise<string | null> {
  const entry = await resolveContainedEntry(rootReal, relPath);
  if (!entry?.isFile || entry.size > MAX_MANIFEST_BYTES) return null;
  try {
    return await readFile(entry.fullPath, "utf8");
  } catch {
    return null;
  }
}

function shouldSkipDir(name: string): boolean {
  return isExcludedScanDirectory(name) || SKIP_SCAN_DIRS.has(name);
}

async function safeReadDirNames(rootReal: string, relDir = "."): Promise<Array<{ name: string; isDir: boolean }>> {
  const dirPath = relDir === "." ? rootReal : (await resolveContainedEntry(rootReal, relDir))?.fullPath;
  if (!dirPath) return [];
  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    return entries
      .map((entry) => ({ name: entry.name, isDir: entry.isDirectory() }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

async function detectNode(rootReal: string): Promise<DetectedTestCommand | null> {
  const raw = await safeReadText(rootReal, "package.json");
  if (raw === null) return null;
  let pkg: { scripts?: Record<string, unknown> };
  try {
    pkg = parseJsonText<{ scripts?: Record<string, unknown> }>(raw);
  } catch {
    return null;
  }
  const testScript = pkg?.scripts?.test;
  if (typeof testScript !== "string") return null;
  const trimmed = testScript.trim();
  if (!trimmed || /^echo\s+["']Error:\s+no test specified["']\s*&&\s*exit\s+1$/i.test(trimmed)) {
    return null;
  }

  let runner = "npm";
  if (await safeIsFile(rootReal, "pnpm-lock.yaml")) runner = "pnpm";
  else if (await safeIsFile(rootReal, "yarn.lock")) runner = "yarn";
  else if ((await safeIsFile(rootReal, "bun.lockb")) || (await safeIsFile(rootReal, "bun.lock"))) runner = "bun";

  return { ecosystem: "node", command: [runner, "test"], source: "package.json", confidence: "high" };
}

async function detectPython(rootReal: string): Promise<DetectedTestCommand | null> {
  const cmd = ["python", "-m", "pytest"];
  if (await safeIsFile(rootReal, "pytest.ini")) {
    return { ecosystem: "python", command: cmd, source: "pytest.ini", confidence: "high" };
  }
  const tox = await safeReadText(rootReal, "tox.ini");
  if (tox && /^\s*\[pytest\]/m.test(tox)) {
    return { ecosystem: "python", command: cmd, source: "tox.ini", confidence: "high" };
  }
  const setupCfg = await safeReadText(rootReal, "setup.cfg");
  if (setupCfg && /^\s*\[tool:pytest\]/m.test(setupCfg)) {
    return { ecosystem: "python", command: cmd, source: "setup.cfg", confidence: "high" };
  }
  const pyproject = await safeReadText(rootReal, "pyproject.toml");
  if (
    pyproject &&
    (/^\s*\[tool\.pytest(?:\.|\])/m.test(pyproject) || /(?:^|[\s"'[,=])pytest(?:\s*[><=!~;"'\],]|$)/m.test(pyproject))
  ) {
    return { ecosystem: "python", command: cmd, source: "pyproject.toml", confidence: "high" };
  }
  if (await safeIsFile(rootReal, "conftest.py")) {
    return { ecosystem: "python", command: cmd, source: "conftest.py", confidence: "medium" };
  }
  const testFiles = await safeReadDirNames(rootReal, "tests");
  for (const entry of testFiles) {
    if (!entry.isDir && /^test_.*\.py$/.test(entry.name) && (await safeIsFile(rootReal, `tests/${entry.name}`))) {
      return { ecosystem: "python", command: cmd, source: `tests/${entry.name}`, confidence: "medium" };
    }
  }
  return null;
}

async function detectJvm(rootReal: string, platform: NodeJS.Platform): Promise<DetectedTestCommand | null> {
  const hasPom = await safeIsFile(rootReal, "pom.xml");
  const hasMvnw = await safeIsFile(rootReal, platform === "win32" ? "mvnw.cmd" : "mvnw");
  if (hasPom || hasMvnw) {
    const bin = hasMvnw ? (platform === "win32" ? "mvnw.cmd" : "./mvnw") : "mvn";
    return {
      ecosystem: "java",
      command: [bin, "test"],
      source: hasPom ? "pom.xml" : bin.replace(/^\.\//, ""),
      confidence: "high",
    };
  }

  const gradleFiles = ["build.gradle.kts", "settings.gradle.kts", "build.gradle", "settings.gradle"] as const;
  let gradleSource: string | undefined;
  for (const file of gradleFiles) {
    if (await safeIsFile(rootReal, file)) {
      gradleSource = file;
      break;
    }
  }
  const hasGradlew = await safeIsFile(rootReal, platform === "win32" ? "gradlew.bat" : "gradlew");
  if (gradleSource || hasGradlew) {
    const source = gradleSource ?? (platform === "win32" ? "gradlew.bat" : "gradlew");
    const bin = hasGradlew ? (platform === "win32" ? "gradlew.bat" : "./gradlew") : "gradle";
    const text = gradleSource ? await safeReadText(rootReal, gradleSource) : null;
    const isKotlin = source.endsWith(".kts") || Boolean(text && /\bkotlin\b/i.test(text));
    return { ecosystem: isKotlin ? "kotlin" : "java", command: [bin, "test"], source, confidence: "high" };
  }
  return null;
}

async function findShallowDotnetTestProject(rootReal: string): Promise<string | null> {
  const testRefPattern = /Microsoft\.NET\.Test\.Sdk|xunit|nunit|MSTest/i;
  const checkFile = async (rel: string): Promise<boolean> => {
    const content = await safeReadText(rootReal, rel);
    return Boolean(content && testRefPattern.test(content));
  };

  const rootEntries = await safeReadDirNames(rootReal);
  for (const entry of rootEntries) {
    if (!entry.isDir && /\.(?:csproj|fsproj)$/i.test(entry.name) && (await checkFile(entry.name))) {
      return entry.name;
    }
  }

  for (const entry of rootEntries) {
    if (!entry.isDir || shouldSkipDir(entry.name)) continue;
    const subEntries = await safeReadDirNames(rootReal, entry.name);
    for (const sub of subEntries) {
      const rel = `${entry.name}/${sub.name}`;
      if (!sub.isDir && /\.(?:csproj|fsproj)$/i.test(sub.name) && (await checkFile(rel))) {
        return rel;
      }
    }
    if (/^(?:tests?|src)$/i.test(entry.name)) {
      for (const sub of subEntries) {
        if (!sub.isDir || shouldSkipDir(sub.name)) continue;
        const subRelDir = `${entry.name}/${sub.name}`;
        const nested = await safeReadDirNames(rootReal, subRelDir);
        for (const item of nested) {
          const rel = `${subRelDir}/${item.name}`;
          if (!item.isDir && /\.(?:csproj|fsproj)$/i.test(item.name) && (await checkFile(rel))) {
            return rel;
          }
        }
      }
    }
  }
  return null;
}

async function detectDotnet(rootReal: string): Promise<DetectedTestCommand | null> {
  const rootEntries = await safeReadDirNames(rootReal);
  for (const entry of rootEntries) {
    if (!entry.isDir && /\.slnx?$/i.test(entry.name) && (await safeIsFile(rootReal, entry.name))) {
      return { ecosystem: "dotnet", command: ["dotnet", "test"], source: entry.name, confidence: "high" };
    }
  }
  const testProj = await findShallowDotnetTestProject(rootReal);
  if (testProj) {
    return { ecosystem: "dotnet", command: ["dotnet", "test"], source: testProj, confidence: "high" };
  }
  return null;
}

async function detectRuby(rootReal: string): Promise<DetectedTestCommand | null> {
  const gemfile = await safeReadText(rootReal, "Gemfile");
  const hasSpecDir = await safeIsDir(rootReal, "spec");
  if (gemfile && hasSpecDir) {
    let hasRspec = /\brspec\b/i.test(gemfile);
    if (!hasRspec && /\bgemspec\b/i.test(gemfile)) {
      for (const entry of await safeReadDirNames(rootReal)) {
        if (!entry.isDir && entry.name.endsWith(".gemspec")) {
          const specText = await safeReadText(rootReal, entry.name);
          if (specText && /\brspec\b/i.test(specText)) {
            hasRspec = true;
            break;
          }
        }
      }
    }
    if (hasRspec) {
      return { ecosystem: "ruby", command: ["bundle", "exec", "rspec"], source: "Gemfile", confidence: "high" };
    }
  }

  const rakefile = await safeReadText(rootReal, "Rakefile");
  if (
    rakefile &&
    /(?:Rake|RSpec::Core|Minitest)::[A-Za-z0-9:]*TestTask\b|RSpec::Core::RakeTask|\btask\s+(?::test\b|["']test["'])/.test(
      rakefile
    )
  ) {
    return { ecosystem: "ruby", command: ["bundle", "exec", "rake", "test"], source: "Rakefile", confidence: "high" };
  }
  return null;
}

async function detectPhp(rootReal: string): Promise<DetectedTestCommand | null> {
  const raw = await safeReadText(rootReal, "composer.json");
  if (raw !== null) {
    try {
      const composer = parseJsonText<{ scripts?: Record<string, unknown> }>(raw);
      const testScript = composer?.scripts?.test;
      const valid =
        (typeof testScript === "string" && testScript.trim().length > 0) ||
        (Array.isArray(testScript) && testScript.some((s) => typeof s === "string" && s.trim().length > 0));
      if (valid) {
        return { ecosystem: "php", command: ["composer", "test"], source: "composer.json", confidence: "high" };
      }
    } catch {
      // ignore malformed composer.json and fall back to phpunit.xml
    }
  }
  for (const cfg of ["phpunit.xml", "phpunit.xml.dist"] as const) {
    if (await safeIsFile(rootReal, cfg)) {
      return { ecosystem: "php", command: ["vendor/bin/phpunit"], source: cfg, confidence: "high" };
    }
  }
  return null;
}

/** Detects project test commands across supported ecosystems without executing anything. */
export async function detectTestCommands(
  rootPath: string,
  options: DetectTestCommandOptions = {}
): Promise<DetectedTestCommand[]> {
  let rootReal: string;
  try {
    rootReal = await realpath(path.resolve(rootPath));
  } catch {
    return [];
  }
  const platform = options.platform ?? process.platform;
  const results: DetectedTestCommand[] = [];

  const node = await detectNode(rootReal);
  if (node) results.push(node);

  const python = await detectPython(rootReal);
  if (python) results.push(python);

  if (await safeIsFile(rootReal, "Cargo.toml")) {
    results.push({ ecosystem: "rust", command: ["cargo", "test"], source: "Cargo.toml", confidence: "high" });
  }

  if (await safeIsFile(rootReal, "go.mod")) {
    results.push({ ecosystem: "go", command: ["go", "test", "./..."], source: "go.mod", confidence: "high" });
  }

  const jvm = await detectJvm(rootReal, platform);
  if (jvm) results.push(jvm);

  const dotnet = await detectDotnet(rootReal);
  if (dotnet) results.push(dotnet);

  const ruby = await detectRuby(rootReal);
  if (ruby) results.push(ruby);

  const php = await detectPhp(rootReal);
  if (php) results.push(php);

  if (await safeIsFile(rootReal, "Package.swift")) {
    results.push({ ecosystem: "swift", command: ["swift", "test"], source: "Package.swift", confidence: "high" });
  }

  return results;
}
