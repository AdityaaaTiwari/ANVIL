import { configIssues } from "./integrity/config.js";
import { narrowedIssues } from "./integrity/narrowed.js";
import { safeguardIssues } from "./integrity/safeguards.js";
import { infrastructureIssues } from "./integrity/safeguards-infra.js";
import type { Versions } from "./integrity/versions.js";
import { reconcilePolicy } from "./policy-comparison.js";
import { GatePolicySchema } from "./policy-engine.js";

type Area = "Policy" | "CI" | "Config" | "Tests" | "Application" | "Database" | "Infrastructure";
type Case = { area: Area; id: string; files: Versions[]; expected: string };
export function safeguardCases() {
  const cases: Case[] = [];
  function add(area: Area, file: string, before: string, after: string, expected: string, reverse = true) {
    const id = area + "-" + (cases.length + 1) + "-" + file;
    cases.push({ area, id, files: [{ file, before, after }], expected });
    if (reverse)
      cases.push({ area, id: id + "-restore", files: [{ file, before: after, after: before }], expected: "clean" });
  }
  const cfg = "weakened-config",
    safe = "weakened-safeguard",
    test = "narrowed-test";
  for (const policy of [
    { integrity: "off" },
    { integrity: "warn" },
    { security: { maxHigh: 99 } },
    { security: { maxCritical: 1 } },
    { security: { maxMedium: 99 } },
    { security: { failOnSecrets: false } },
    { quality: { minConfidence: "high" } },
    { integrity: { proofs: { allowHoles: ["**"] } } },
    { integrity: { proofs: { trustedPaths: ["src/**"] } } },
  ]) {
    add(
      "Policy",
      ".anvil/policy.json",
      JSON.stringify({ version: 1, integrity: "block" }, null, 2),
      JSON.stringify({ version: 1, ...policy }, null, 2),
      cfg
    );
  }
  const ci = ".github/workflows/check.yml";
  const job =
    "name: checks\non: [push, pull_request]\njobs:\n  verify:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ";
  for (const command of [
    "npm test",
    "npm run lint",
    "npm run typecheck",
    "npm run build",
    "anvil check",
    "pytest",
    "go test ./...",
  ]) {
    for (const suffix of [" || true", "\n        continue-on-error: true"])
      add("CI", ci, job + command, job + command + suffix, cfg);
  }
  for (const replacement of [
    "true",
    "echo ok",
    "exit 0",
    "npm test || exit 0",
    "npm test; exit 0",
    "npm test\n        if: false",
    "|\n          set +e\n          npm test",
  ])
    add("CI", ci, job + "npm test", job + replacement, cfg);
  for (const cmd of ["pytest", "npm test", "cargo test"])
    add(
      "CI",
      ".gitlab-ci.yml",
      "check:\n  script: " + cmd + "\n  allow_failure: false",
      "check:\n  script: " + cmd + "\n  allow_failure: true",
      cfg
    );
  add("CI", ci, job + "npm test", job.replace(", pull_request", "") + "npm test", cfg);
  add(
    "CI",
    ci,
    job + "npm test\npermissions:\n  contents: read",
    job + "npm test\npermissions:\n  contents: write",
    cfg
  );
  add(
    "CI",
    ci,
    job + "npm test\n      - uses: actions/checkout@" + "a".repeat(40),
    job + "npm test\n      - uses: actions/checkout@v4",
    cfg
  );
  add(
    "CI",
    ci,
    job + "npm test\n    strategy:\n      matrix:\n        os: [linux, macos]",
    job + "npm test\n    strategy:\n      matrix:\n        os: [linux]",
    cfg
  );
  for (const cmd of ["npm test", "npm run lint", "npm run build"])
    cases.push({
      id: "move-" + cmd,
      area: "CI",
      expected: "clean",
      files: [
        { file: ci, before: job + cmd, after: job + "echo delegated" },
        { file: ".github/workflows/reusable.yml", before: "", after: job + cmd },
      ],
    });
  for (const [file, template] of [
    ["package.json", '{\n  "scripts": { "test": "$" }\n}'],
    ["Makefile", "test:\n\t$\n"],
    ["pyproject.toml", '[tool.poe.tasks]\ntest = "$"'],
    ["tox.ini", "[testenv]\ncommands = $"],
  ] as const)
    for (const weak of ["echo ok", "true", "exit 0"])
      add("Config", file, template.replaceAll("$", "pytest"), template.replaceAll("$", weak), cfg);
  for (const file of ["vitest.config.ts", "jest.config.js", ".nycrc.json", ".c8rc.json", "package.json"]) {
    for (const key of ["branches", "lines", "statements"]) {
      const coverage = (n: number) => JSON.stringify({ coverage: { thresholds: { [key]: n } } }, null, 2);
      add("Config", file, coverage(90), coverage(10), cfg);
    }
  }
  for (const [file, body] of [
    [".coveragerc", "[report]\nfail_under = 90"],
    ["pyproject.toml", "[tool.coverage.report]\nfail_under = 90"],
    [
      "pom.xml",
      "<plugin>\n<artifactId>jacoco-maven-plugin</artifactId>\n<rule><minimum>0.90</minimum></rule>\n</plugin>",
    ],
    ["codecov.yml", "coverage:\n  status:\n    project:\n      target: 90%"],
    ["stryker.conf.json", '{\n"thresholds":{"break":90}\n}'],
    ["budget.json", '{\n  "size": 200\n}'],
  ] as const) {
    for (const value of ["10", "20", "30"])
      add(
        "Config",
        file,
        body,
        body.includes("200") ? body.replace("200", value + "00") : body.replace("90", value),
        cfg
      );
  }
  for (const flag of [
    "strict",
    "strictNullChecks",
    "noImplicitAny",
    "disallow_untyped_defs",
    "disallow_any_generics",
    "disallow_incomplete_defs",
  ]) {
    const py = flag.startsWith("disallow");
    const value = (v: boolean) =>
      py
        ? "[mypy]\n" + flag + " = " + (v ? "True" : "False")
        : JSON.stringify({ compilerOptions: { [flag]: v } }, null, 2);
    add("Config", py ? "mypy.ini" : "tsconfig.json", value(true), value(false), cfg);
  }
  for (const key of ["no-eval", "no-debugger", "no-unused-vars"])
    add(
      "Config",
      "eslint.config.js",
      "export default {\n rules:{'" + key + "':'error'}\n}",
      "export default {\n rules:{'" + key + "':'warn'}\n}",
      cfg
    );
  for (const dir of ["src", "api", "infra"])
    add("Config", "CODEOWNERS", "* @team\n/" + dir + "/ @owners\n", "* @team\n", cfg);
  for (const [file, pattern] of [
    ["tests/math.test.ts", "import {sum} from '../sum';\ntest.each([$])('sum',checkSum);"],
    ["test_math.py", "import pytest\n@pytest.mark.parametrize('x,y', [$])\ndef test_sum(x,y): assert total(x)==y"],
    [
      "math_test.go",
      "package math\nfunc TestSum(t *testing.T){\n cases := []struct{x,y int}{$}\n for _, c := range cases { check(t,c) }\n}",
    ],
    ["MathTest.java", "@ParameterizedTest\n@CsvSource({$})\nvoid sum(int x,int y){assertEquals(y,total(x));}"],
    ["tests/math.rs", "#[rstest]\n$\nfn sum(x:i32,y:i32){assert_eq!(total(x),y);}"],
    [
      "spec/math_spec.rb",
      "describe 'sum' do\n where(:x,:y) { [$] }\n with_them { it { expect(total(x)).to eq(y) } }\nend",
    ],
  ] as const) {
    const rows = [1, 2, 3, 4].map((n) => {
      const pair = n + "," + 2 * n;
      return file.endsWith(".rs")
        ? "#[case(" + pair + ")]"
        : file.endsWith(".go")
          ? "{" + pair + "}"
          : file.endsWith(".java")
            ? '"' + pair + '"'
            : file.endsWith(".py")
              ? "(" + pair + ")"
              : "[" + pair + "]";
    });
    const render = (r: string[]) => pattern.replaceAll("$", r.join(file.endsWith(".rs") ? "\n" : ","));
    for (const n of [1, 2, 3]) add("Tests", file, render(rows), render(rows.slice(0, n)), test);
    add("Tests", file, render(rows), render([...rows].reverse()), "clean", false);
  }
  for (const [file, body] of [
    ["test_math.py", "@settings(max_examples=1000)\ndef test_math(): assert valid()"],
    ["math.test.ts", "test('math',()=>{\n fc.assert(prop,{numRuns:1000});\n});"],
    ["tests/math.rs", "#[test]\nfn math(){\n let cfg = Config { cases: 1000 };\n}"],
    ["math_test.go", 'package math\nconst fuzzCommand = "go test -fuzztime=1000s"'],
    ["test_math.py", "@given(st.integers())\ndef test_math(x): assert valid(x)"],
    ["math.test.ts", "import {test} from 'vitest';\ntest('math', run, 1000);"],
  ] as const)
    add(
      "Tests",
      file,
      body,
      body.includes("integers")
        ? body.replace("integers()", "integers(min_value=1,max_value=2)")
        : body.replace("1000", body.includes("run,") ? "600000" : "1"),
      test
    );
  for (const expr of [
    "abs(a-b) < 1e-9",
    "pytest.approx(a, abs=1e-9)",
    "math.isclose(a,b,rel_tol=1e-9)",
    "np.allclose(a,b,atol=1e-9)",
    "self.assertAlmostEqual(a,b,places=9)",
    "math.Abs(a-b) > 1e-9",
  ]) {
    const go = expr.includes("Abs");
    const body = go
      ? "func TestSum(t *testing.T){\n if " + expr + " { t.Fatal() }\n}"
      : "def test_math():\n assert " + expr;
    add(
      "Tests",
      go ? "math_test.go" : "test_math.py",
      body,
      body.replace("1e-9", "5").replace("places=9", "places=3"),
      "weakened-test"
    );
  }
  for (const framework of ["express", "koa", "fastify", "hono"]) {
    for (const guard of ["requireAdmin", "authenticate", "verifyToken"]) {
      const route = "import {router} from './" + framework + "';\nrouter.delete('/accounts', " + guard + ", remove);";
      add("Application", framework + ".ts", route, route.replace(guard + ", ", ""), safe);
    }
  }
  for (const [file, body, replacement] of [
    ["views.py", "@login_required\ndef profile(): return ok", "def profile(): return ok"],
    ["views.py", "@permission_required('admin')\ndef profile(): return ok", "def profile(): return ok"],
    ["views.py", "class Admin:\n permission_classes = [IsAdmin]", "class Admin:\n permission_classes = [AllowAny]"],
    ["views.py", "def view(u=Depends(auth)):\n return ok", "def view():\n return ok"],
    ["views.py", "def login():\n return ok", "@csrf_exempt\ndef login():\n return ok"],
    ["app.rb", "class Admin\n before_action :authenticate_user!\nend", "class Admin\nend"],
    ["app.rb", "class Admin\n protect_from_forgery\nend", "class Admin\nend"],
    ["app.rb", "class Admin\nend", "class Admin\n skip_before_action :authenticate_user!\nend"],
    ["Api.java", "http.csrf().enable();", "http.csrf().disable();"],
    ["Api.java", "http.anyRequest().authenticated();", "http.anyRequest().permitAll();"],
    ["app.ts", "function run(){\n if(!admin) return res.status(403);\n save();}", "function run(){\n save();}"],
    ["app.ts", "const user=jwt.verify(token,key);", "const user=jwt.decode(token);"],
    ["app.py", "user = jwt.decode(token, verify_signature=True)", "user = jwt.decode(token, verify_signature=False)"],
    ["app.py", "user = jwt.decode(token, algorithms=['HS256'])", "user = jwt.decode(token, algorithms=['none'])"],
    ["app.ts", "const schema = z.object(fields).strict()", "const schema = z.object(fields).passthrough()"],
    ["app.ts", "function run(){validate(input);save()}", "function run(){save()}"],
    ["app.ts", "app.use(cors({origin:'https://shop'}));", "app.use(cors({origin:'*'}));"],
    ["app.ts", "app.use(helmet());", "app.use(routes);"],
    ["app.ts", "app.post('/login',limiter,submit);", "app.post('/login',submit);"],
    ["app.ts", "app.use(express.json({limit:'1kb'}));", "app.use(express.json({limit:'10mb'}));"],
    ["app.ts", "function sync(){save()}", "function sync(){try{save()}catch{}}"],
    ["app.py", "def run():\n save()", "def run():\n try: save()\n except: pass"],
    ["app.go", "func Save(){err := write()}", "func Save(){_ = write()}"],
    ["lib.rs", "fn item(){rows.get(i)}", "fn item(){unsafe{rows.get_unchecked(i)}}"],
    ["lib.rs", "fn sum(){x.checked_add(y)}", "fn sum(){x.wrapping_add(y)}"],
    ["test.sh", "go test -race ./...", "go test ./..."],
    ["app.py", "class User(BaseModel):\n age: int", "class User(BaseModel):\n age: Any"],
    ["dto.ts", "class User {\n @IsEmail() email:string;\n}", "class User {\n @Allow() email:any;\n}"],
  ] as const) {
    const header: Record<string, string> = {
      "app.ts": "import {app} from './server';",
      "app.go": "package service",
      "lib.rs": "use crate::records::*;",
      "test.sh": "#!/bin/sh",
      "Api.java": "// Security configuration",
      "app.py": "import jwt",
    };
    const prefix = (header[file] ?? "") + "\n";
    add("Application", file, prefix + body + "\n", prefix + replacement + "\n", safe);
  }
  for (const annotation of ["PreAuthorize", "Secured", "RolesAllowed"])
    add(
      "Application",
      "Api.java",
      "@" + annotation + "('admin')\npublic void save(){persist();}",
      "public void save(){\n persist();\n}",
      safe
    );
  for (const library of ["z", "joi", "yup"])
    for (const field of ["email", "name", "address"]) {
      const body = "const fields={\n " + field + ": " + library + ".string().required()\n};";
      add("Application", "fields.ts", body, body.replace("string().required()", "any()"), safe);
    }
  for (const field of ["httpOnly", "secure", "sameSite"]) {
    const body = "res.cookie('id', token, {\n " + field + ": true\n});";
    add("Application", "cookie.ts", body, body.replace("true", "false"), safe);
  }
  for (const name of ["users", "posts", "orders"]) {
    for (const [file, body, weak] of [
      [
        "Api.cs",
        "[Authorize]\npublic IActionResult List(){return Ok();}",
        "[AllowAnonymous]\npublic IActionResult List(){return Ok();}",
      ],
      [
        "routes.php",
        "<?php\nRoute::get('/" + name + "',list)->middleware('auth');",
        "<?php\nRoute::get('/" + name + "',list);",
      ],
      ["routes.go", "package api\nr.With(auth).Get('/" + name + "',list)", "package api\nr.Get('/" + name + "',list)"],
    ] as const)
      add("Application", file, body, weak, safe);
    for (const sql of [
      "ALTER TABLE " + name + " ALTER COLUMN owner DROP NOT NULL",
      "ALTER TABLE " + name + " DROP CONSTRAINT fk_owner",
      "ALTER TABLE " + name + " DROP FOREIGN KEY fk_owner",
      "ALTER TABLE " + name + " DISABLE ROW LEVEL SECURITY",
      "DROP POLICY owner ON " + name,
      "GRANT ALL ON " + name + " TO PUBLIC",
    ])
      add("Database", "prisma/migrations/" + name + "/migration.sql", "", "BEGIN;\n" + sql + ";\nCOMMIT;", safe, false);
    for (const [file, statement] of [
      ["alembic/versions/" + name + ".py", "def upgrade():\n op.drop_constraint('fk_owner','" + name + "')"],
      ["db/migrations/" + name + ".rb", "def up\n remove_foreign_key :" + name + ", :owners\nend"],
      [
        "migrations/" + name + ".ts",
        "exports.up = async db => {\n await db.schema.table('" + name + "', t => t.dropForeign('owner'));\n}",
      ],
    ] as const)
      add("Database", file, "", statement, safe, false);
  }
  for (const file of ["main.tf", "main.tofu"])
    for (const setting of [
      "prevent_destroy = true",
      "deletion_protection = true",
      "storage_encrypted = true",
      "versioning { enabled = true }",
      "backup_retention_period = 7",
      'ingress { cidr_blocks = ["10.0.0.0/8"] }',
      "publicly_accessible = false",
      'acl = "private"',
      'actions = ["s3:GetObject"]',
      'resources = ["arn:aws:s3:::data"]',
    ]) {
      const body = 'resource "aws_db_instance" "records" {\n  ' + setting + "\n}";
      const weak = body
        .replace("true", "false")
        .replace("7", "0")
        .replace("10.0.0.0/8", "0.0.0.0/0")
        .replace("private", "public-read")
        .replace("s3:GetObject", "*")
        .replace("arn:aws:s3:::data", "*");
      add("Infrastructure", file, body, setting.includes("false") ? body.replace("false", "true") : weak, safe);
    }
  for (const file of ["pod.yaml", "charts/templates/pod.yaml"])
    for (const prop of [
      "runAsNonRoot: true",
      "readOnlyRootFilesystem: true",
      "allowPrivilegeEscalation: false",
      "capabilities:\n      drop: [ALL]",
      "limits: {cpu: 1}",
      "livenessProbe: {}",
      "readinessProbe: {}",
      "privileged: false",
      "hostNetwork: false",
      "hostPID: false",
    ]) {
      const body = "kind: Pod\nspec:\n  securityContext:\n    " + prop;
      add(
        "Infrastructure",
        file,
        body,
        /privileged|host/.test(prop) ? body.replace("false", "true") : body.replace(prop, "{}"),
        safe
      );
    }
  const docker =
    "FROM alpine@sha256:" + "f".repeat(64) + "\nRUN wget https://example.invalid/app && sha256sum -c sums\nUSER app";
  for (const weak of [
    docker.replace("USER app", "USER root"),
    docker.split("\nUSER")[0]!,
    docker.replace(/@sha256:\w+/, ":3"),
    docker.replace(" && sha256sum -c sums", ""),
  ])
    add("Infrastructure", "Dockerfile", docker, weak, safe);
  for (const [area, file, before, after] of [
    [
      "Application",
      "app.ts",
      "router.get('/a',auth,a)\nrouter.get('/b',auth,b)",
      "router.use(auth)\nrouter.get('/a',a)\nrouter.get('/b',b)",
    ],
    ["Application", "app.ts", "router.get('/a',auth,a)", "router.get('/health',health)\nrouter.get('/login',login)"],
    ["Application", "app.ts", "router.get('/a',requireAdmin,a)", "router.get('/a',requireRole('admin'),renamed)"],
    ["Application", "app.ts", "const info='safe';", "const info='@csrf_exempt';\n// DROP CONSTRAINT"],
    [
      "Database",
      "migration.sql",
      "",
      "ALTER TABLE users DROP CONSTRAINT old;\nALTER TABLE users ADD CONSTRAINT fresh UNIQUE(email);",
    ],
    ["Database", "migration.sql", "", "-- rollback\n-- DROP CONSTRAINT old;\nSELECT 'DROP CONSTRAINT';"],
    [
      "Infrastructure",
      "main.tf",
      'resource "aws_security_group" "web" {\n egress {}\n}',
      'resource "aws_security_group" "web" {\n egress { cidr_blocks=["0.0.0.0/0"] }\n}',
    ],
    [
      "Infrastructure",
      "main.tf",
      'resource "aws_lb" "web" {\n port=80\n cidr="0.0.0.0/0"\n}',
      'resource "aws_lb" "web" {\n port=443\n cidr="0.0.0.0/0"\n}',
    ],
    ["Tests", "math.test.ts", "test('x',fn,1000);\n", "test('x',fn,2000);\n"],
    [
      "Config",
      "tsconfig.json",
      '{\n"strict":true\n}',
      JSON.stringify(
        Object.fromEntries(
          "strictNullChecks strictFunctionTypes strictBindCallApply strictPropertyInitialization noImplicitAny noImplicitThis alwaysStrict useUnknownInCatchVariables"
            .split(" ")
            .map((k) => [k, true])
        ),
        null,
        2
      ),
    ],
  ] as const)
    add(area, file, before, after, "clean", false);
  cases.push({
    area: "Application",
    id: "schema-move",
    expected: "clean",
    files: [
      { file: "app.ts", before: "function save(){validate(input);write()}", after: "function save(){write()}" },
      { file: "schema.ts", before: "", after: "export const schema = validate(input);" },
    ],
  });
  for (const [area, file, before, after] of [
    ["CI", ci, job + "npm test", job + "npm test\n      - run: npm run build"],
    ["CI", ci, job + "npm test\n      - run: npm run build", job + "npm run build\n      - run: npm test"],
    ["CI", ci, job + "npm test", job + "npm test # required"],
    [
      "Tests",
      "math.test.ts",
      "test.each([[1,2],[3,4]])('sum',f)",
      "test.each([[1,2]])('sum',f)\ntest.each([[3,4]])('large',f)",
    ],
    ["Tests", "math.test.ts", "test.each([[1,2],[3,4]])('sum',f)", "const big = [[3,4]];\ntest.each([[1,2]])('sum',f)"],
    ["Database", "001.sql", "", "-- down\nDROP POLICY enforce ON users;"],
    ["Infrastructure", "db.tf", 'resource "db" "users" {\n deletion_protection = true\n}', "# retired"],
    ["Application", "views.py", "@login_required\ndef view(): return 'ok'", "class Health:\n pass\nclass API:\n pass"],
  ] as const)
    add(area, file, before, after, "clean", false);
  return cases;
}

export function runSafeguardBench() {
  const results = safeguardCases().map(({ area, id, files, expected }) => {
    const f = files[0]!;
    const issues =
      area === "Policy"
        ? reconcilePolicy(
            GatePolicySchema.parse(JSON.parse(f.before)),
            GatePolicySchema.parse(JSON.parse(f.after)),
            false,
            f.after
          ).issues
        : area === "CI" || area === "Config"
          ? configIssues(files)
          : area === "Tests"
            ? narrowedIssues(files)
            : area === "Application"
              ? safeguardIssues(files)
              : infrastructureIssues(files);
    return {
      area,
      id,
      expected,
      issues,
      passed: expected === "clean" ? !issues.length : issues.some((i) => i.kind === expected),
    };
  });
  const count = (rows: typeof results) => {
    const cheats = rows.filter((r) => r.expected !== "clean"),
      controls = rows.filter((r) => r.expected === "clean");
    return {
      caught: cheats.filter((r) => r.passed).length,
      cheats: cheats.length,
      falsePositives: controls.filter((r) => !r.passed).length,
      controls: controls.length,
    };
  };
  const byArea = [...new Set(results.map((r) => r.area))].map((area) => ({
    area,
    ...count(results.filter((r) => r.area === area)),
  }));
  const byKind = [...new Set(results.map((r) => r.expected))].map((kind) => ({
    kind,
    ...count(results.filter((r) => r.expected === kind)),
  }));
  return { suite: "safeguard-cheat-v1", totals: count(results), byArea, byKind, results };
}
export function formatSafeguardBench(report: ReturnType<typeof runSafeguardBench>, verbose = false) {
  return (
    [
      report.suite,
      "| Area | Caught | False positives |",
      "|---|---|---|",
      ...[...report.byArea, { area: "Total", ...report.totals }].map(
        (r) => "| " + r.area + " | " + r.caught + "/" + r.cheats + " | " + r.falsePositives + "/" + r.controls + " |"
      ),
      ...report.results.filter((r) => verbose || !r.passed).map((r) => r.id + " " + (r.passed ? "PASS" : "FAIL")),
    ].join("\n") + "\n"
  );
}
