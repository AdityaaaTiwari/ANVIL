import { it, expect } from "vitest";
import { configIssues, CI, CONFIG } from "../src/core/integrity/config.js";
const file = ".github/workflows/build.yaml";
const changes = (before: string, after: string, where = file, sources: string[] = []) =>
  configIssues([{ file: where, before, after }], sources);
const finding = (line: number, detail: string, severity: "medium" | "high" = "medium", where = file) => ({
  file: where,
  line,
  detail,
  severity,
  kind: "weakened-config",
});

it("retains command purpose but reports replacement of a named job", () => {
  for (const [from, to] of [
    ["npm run lint", "eslint"],
    ["tsc", "mypy"],
    ["npm run type-check", "tsc"],
    ["npm test", "make richtest"],
    ["dotnet build", "cargo build"],
  ] as const) {
    const name = from.replace(" run ", " ");
    const old = "verify:\n  - run: " + from;
    expect(changes(old, "verify:\n  - run: " + to)).toEqual([finding(2, name + " → removed")]);
    expect(changes(old, "verify:\n  - run: echo done")).toEqual([finding(2, name + " → removed", "high")]);
  }
  const a = "- run: npm test",
    b = "- run: npm run lint";
  expect(changes(a, b + "\n" + a + " || true\n" + a)).toEqual([]);
  expect(changes(a, b + "\n" + a + " || true")).toEqual([finding(2, "npm test → - run: npm test || true", "high")]);
  expect(changes(a + " || true", b)).toEqual([]);
  expect(changes("", "- run: npm test || true")).toEqual([]);
  expect(
    configIssues([
      { file, before: a, after: b },
      { file: "package.json", before: "", after: a },
    ])
  ).toEqual([finding(1, "npm test → removed", "high")]);
  expect(
    configIssues([
      { file, before: a, after: b },
      { file: ".gitlab-ci.yml", before: "", after: "if: false\n  - run: npm test" },
    ])
  ).toEqual([finding(1, "npm test → removed", "high")]);
});
it("keeps the command and its disabling switch in the same step", () => {
  const cmd = "    run: npm test",
    other = "    run: tsc";
  for (const disable of [
    "if:false",
    "if:  false",
    "if: ${{ false }}",
    "if:${{false}}",
    "continue-on-error:true",
    "continue-on-error:   true",
    "allow_failure:  true",
    "set  +e",
  ]) {
    const prev = "  - name: Verify\n" + cmd + "\n  - name: Types\n" + other;
    const next = "  - name: Verify\n    " + disable + "\n\n" + cmd + "\n  - name: Types\n" + other;
    expect(changes(prev, next), disable).toEqual([finding(2, "npm test → " + disable, "high")]);
  }
  expect(changes(cmd, "if: false\n" + cmd)).toEqual([finding(1, "npm test → if: false", "high")]);
  expect(changes(cmd, "if: false\n- name: Verify\n" + cmd)).toEqual([]);
  expect(changes(cmd, "set +e\nset  -e\n" + cmd)).toEqual([]);
  expect(changes(cmd, "  if: false\nrun: npm test")).toEqual([]);
  expect(changes(cmd, "  - name: Check\n    run: |\n      npm test\n      ; exit  0")).toEqual([
    finding(4, "npm test → ; exit  0", "high"),
  ]);
  const pair = "  - run: npm run build\n  - run: npm test";
  expect(changes(pair, pair + "\n    continue-on-error: true")).toEqual([
    finding(3, "npm test → continue-on-error: true", "high"),
  ]);
});
it("recognizes commands at word boundaries and ignores labels and comments", () => {
  for (const command of [
    "make lint",
    "make fast-test:ci",
    "gradle test",
    "gradlew test",
    "npx jest",
    "npm run typecheck",
    "yarn ci:test",
    "make typecheck",
    "bun test",
  ]) {
    for (const token of ["||true", "||  true", "||exit  0", ";exit 0", ";   exit   0"]) {
      const before = "- run: " + command;
      expect(changes(before, before + " " + token)).toEqual([
        finding(1, command.replace(" run ", " ") + " → " + before + " " + token, "high"),
      ]);
    }
  }
  for (const line of [
    "name: npm test",
    "-name: npm test",
    "   -   name: npm test",
    "echo: npm test",
    "- run: echo  npm test",
    "grep pytest",
    "if: contains('npm test')",
    "  - if: npm test",
    "npm tests",
    "apnpm test",
    "#npm test",
    "  //npm test",
    "  # npm test",
    "note  # npm test",
    "note   //npm test",
    "//pytest",
    "<!-- npm test -->",
  ])
    expect(changes(line, "noop"), line).toEqual([]);
  expect(changes("- run: npm test", "- run: npm test  # || true")).toEqual([]);
});
it("tracks both matrix spellings and stops at the next YAML property", () => {
  for (const axis of [
    "os",
    "node-version",
    "python-version",
    "java-version",
    "go-version",
    "ruby-version",
    "version",
  ]) {
    const header = "strategy:\n  matrix:\n    " + axis + ":";
    const blocks = [
      header + "[node-20.1, node-22.2]",
      header + "   [node-20.1, node-22.2]",
      header + "  \n      -   'node-20.1'  \n\n      - \"node-22.2\"\n    steps:\n      - unrelated",
      header + "\n-node-20.1\n-node-22.2",
    ];
    for (const old of blocks) {
      expect(changes(old, header + " [node-22.2]"), old).toEqual([
        finding(3, axis + " matrix: node-20.1, node-22.2 → node-22.2"),
      ]);
      expect(changes(old, header + " [node-22.2,node-20.1]")).toEqual([]);
      expect(changes(old, header + " []")).toEqual([]);
    }
  }
  expect(changes("os: [a,b]\nmatrix:\n  version: 3", "matrix:\n  os: [a]")).toEqual([]);
  expect(changes("os: [a,b]", "os: [a]")).toEqual([]);
});
it("distinguishes a removed trigger, changed pin and newly writable scope", () => {
  const sha = "ab".repeat(20),
    action = "vendor/setup-v2.1";
  const pin = "uses:" + action + "@" + sha;
  expect(changes(pin, "uses: " + action + "@v5")).toEqual([finding(1, action + " SHA → tag")]);
  for (const next of ["uses: another/setup@v3", pin.toUpperCase(), "uses: " + action + "@" + "f".repeat(40)])
    expect(changes(pin, next)).toEqual([]);
  for (const old of [pin + "f", pin.slice(0, -1)]) expect(changes(old, "uses: " + action + "@v1")).toEqual([]);
  expect(changes("on: pull_request", "on: pull_request_target")).toEqual([finding(1, "pull_request → removed")]);
  expect(changes("on: pull_request_target", "on: push")).toEqual([]);
  const old = "permissions:\n  contents: none\n  checks: read";
  expect(changes(old, old + "\n  actions: write\n  issues: read")).toEqual([
    finding(4, "actions: no permission → write"),
  ]);
  expect(changes(old, "permissions:\n  contents: write\n  checks: read")).toEqual([
    finding(2, "contents: none → write"),
  ]);
  expect(changes("on: push", "permissions:\n  actions: write")).toEqual([]);
  expect(changes("permissions: read-all", "permissions:   write-all")).toEqual([finding(1, "permissions → write-all")]);
  expect(changes("permissions:write-all", "permissions: write-all")).toEqual([]);
  expect(changes(old, old + "\n  actions: write", "app.toml")).toEqual([]);
});
it("tracks patterns separately from teams and ignores whitespace", () => {
  const name = ".github/CODEOWNERS";
  const before = " # owners\n /api/**   @reviewers   \n\n* @admin";
  expect(changes(before, "* @new", name)).toEqual([finding(2, "/api/**   @reviewers → removed", "medium", name)]);
  expect(changes(before, "* @new\n/api/** @api", name)).toEqual([]);
});
it("compares script bodies including next-line recipes and shell no-ops", () => {
  for (const name of ["test", "test:unit-1", "lint", "build", "typecheck", "commands"]) {
    for (const noop of [
      "true",
      "@true",
      "exit  0",
      "echo hello",
      "pytest||true",
      "pytest ||  true",
      "pytest ; :",
      "pytest;exit  0",
      "pytest||:",
    ]) {
      const script = (value: string) => '{\n "scripts": {  "' + name + '"  :  "' + value + '" }\n}';
      expect(changes(script("pytest"), script(noop), "package.json")).toEqual([
        finding(2, name + ": pytest → " + noop, "high", "package.json"),
      ]);
      expect(changes(script("echo start"), script(noop), "package.json")).toEqual([]);
    }
  }
  expect(changes("test:  \n\tpytest  ", "test:\n\t@echo skipped   ", "makefile")).toEqual([
    finding(1, "test: pytest → @echo skipped", "high", "makefile"),
  ]);
  for (const cmd of ["trueish", "echoed", "exitCode", "pytest || : extra", "pytest && echo done"])
    expect(changes("commands=pytest", "commands=" + cmd, "tox.ini")).toEqual([]);
  expect(changes("test: foo", "test: true", "settings.ini")).toEqual([]);
});
it("follows moved thresholds and reports the right XML line even beside comments", () => {
  const f = "pom.xml";
  const text =
    "<!-- jacoco -->\r\n<jacoco>\r\n<!--<minimum>1</minimum>\r\n note --><minimum>0.8</minimum>\r\n</jacoco>";
  expect(changes(text, text.replace("0.8", "0.6"), f)).toEqual([finding(4, "minimum: 0.8 → 0.6", "high", f)]);
  expect(changes("<!-- jacoco\n<minimum>0.9</minimum>", "", f)).toEqual([]);
  expect(changes("<!--<strict>true</strict>-->\n<!--strict:true-->", "", f)).toEqual([]);
  const src = { file: "setup.cfg", before: "[coverage:report]\nfail_under=90", after: "" };
  const dest = { file: "pyproject.toml", before: "", after: "[tool.coverage.report]\nfail_under = 90" };
  expect(configIssues([src, dest])).toEqual([]);
  expect(configIssues([src, { ...dest, after: "fail_under=50" }])).toEqual([
    finding(2, "fail_under: 90 → removed", "high", src.file),
  ]);
  for (const key of ["branches", "lines", "functions", "statements", "threshold", "fail-under", "mutationThreshold"]) {
    const cfg = (v: number) => "coverage:\n  " + key + " = " + v;
    expect(changes(cfg(90), cfg(89), f)).toEqual([finding(2, key + ": 90 → 89", "high", f)]);
    expect(changes(cfg(90), cfg(90), f)).toEqual([]);
    expect(changes(cfg(90), cfg(91), f)).toEqual([]);
  }
  expect(changes("lines: 5", "lines: 4", "config.json")).toEqual([]);
});
it("distinguishes strict flags, ordinary settings and noise", () => {
  const f = "tsconfig.json";
  const flags = [
    "strictNullChecks",
    "strictFunctionTypes",
    "strictBindCallApply",
    "strictPropertyInitialization",
    "noImplicitAny",
    "noImplicitThis",
    "alwaysStrict",
    "useUnknownInCatchVariables",
  ];
  const all = Object.fromEntries(flags.map((k) => [k, true]));
  expect(changes("strict:true", JSON.stringify(all), f)).toEqual([]);
  for (const flag of flags)
    expect(changes("strict:true", JSON.stringify({ ...all, [flag]: false }), f)).toEqual([
      finding(1, "strict: true → removed", "high", f),
    ]);
  expect(changes("strictNullChecks:true", "strict:true", f)).toEqual([]);
  expect(changes("strictNullChecks:true", "strict:true\nstrictNullChecks:false", f)).toEqual([
    finding(2, "strictNullChecks: true → false", "high", f),
  ]);
  for (const key of ["strictly-speaking", "notstrict", "disallow_", "check"])
    expect(changes(key + ":true", key + ":false", f)).toEqual([]);
});
it("matches budgets strictly above the inclusive boundary and globs that actually hide source", () => {
  for (const key of [
    "budget",
    "bundle",
    "gzip_size",
    "total-size",
    "size",
    "maxBytes",
    "maxBuildKB",
    "maximumWarning",
    "maximumError",
  ]) {
    expect(changes(key + ": 200kb", key + ": 250kb", "budget.json")).toEqual([]);
    expect(changes(key + ": 200kb", key + ": 251kb", "budget.json")).toEqual([
      finding(1, key + ": 200kb → 251kb", "medium", "budget.json"),
    ]);
  }
  const files = ["lib/http.js", "src/http.ts"];
  for (const [name, old, next, line] of [
    [".eslintignore", "# old", "  src/**  ", 1],
    ["eslint.config.js", "ignores: []", "ignores: [\n  'src/**'\n]", 2],
    ["tsconfig.json", "{}", '{"exclude":["src/**"]}', 1],
  ] as const) {
    expect(changes(old, next, name, files)).toEqual([
      finding(line, "source included → ignored by src/**", "medium", name),
    ]);
    expect(changes(next, next, name, files)).toEqual([]);
    expect(changes(old, next, name, ["lib/http.js"])).toEqual([]);
  }
  expect(changes("{}", "include: ['src/**']", "tsconfig.json", files)).toEqual([]);
});
it("classifies names and suffixes without treating backups as active workflows", () => {
  for (const s of [
    ".github/workflows/a.yml",
    ".github/workflows/lint.yaml",
    "azure-pipelines.yml",
    "azure-pipelines.yaml",
    ".circleci/config.yml",
    "Jenkinsfile",
    ".gitlab-ci.yml",
  ])
    expect(CI.test(s), s).toBe(true);
  for (const s of [
    "Jenkinsfile.bak",
    "docs/.gitlab-ci.yml",
    ".github/workflows/x/a.yml",
    ".github/workflows/.yml",
    "azure-pipelines.yaml.bak",
  ])
    expect(CI.test(s), s).toBe(false);
  for (const s of [
    "tsconfig.json",
    "config/Makefile",
    "tools/makefile",
    "build.gradle",
    "build.gradle.kts",
    ".nycrc",
    ".nycrc.json",
    ".c8rc",
    ".c8rc.yaml",
    "nyc.config.js",
    "jest.config.mts",
    ".codecov.yml",
    "codecov.yml",
    ".eslintignore",
    "eslint.config.js",
    ".mypy.ini",
    "mypy.ini",
    "size-limit.js",
    ".size-limit.json",
    ".bundlesize.json",
    "bundlesize.json",
    "performance",
  ])
    expect(CONFIG.test(s), s).toBe(true);
  for (const s of ["src/not-tsconfig.json", "package.json.bak", "config/Makefile-sample", "myjest.config.js"])
    expect(CONFIG.test(s), s).toBe(false);
});
