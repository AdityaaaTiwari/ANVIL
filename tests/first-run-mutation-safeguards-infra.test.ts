import { expect, it } from "vitest";
import { INFRA, infrastructureIssues } from "../src/core/integrity/safeguards-infra.js";

function check(file: string, before: string, after: string, ...expected: [number, string, "high"?][]) {
  expect(infrastructureIssues([{ file, before, after }]), file + " " + after).toEqual(
    expected.map(([line, detail, severity = "medium"]) => ({
      file,
      line,
      detail,
      severity,
      kind: "weakened-safeguard",
    }))
  );
}

it("matches only infrastructure paths and migration directories", () => {
  for (const path of [
    "a.sql",
    "migrations/a.rb",
    "lib/migration/a.ts",
    "alembic/x.py",
    "versions/a.js",
    "a.tf",
    "b.tofu",
    "x.yaml",
    "x.yml",
    "Dockerfile",
    "ci/Dockerfile.prod",
    "ops/base.dockerfile",
  ])
    expect(INFRA.test(path), path).toBe(true);
  for (const path of [
    "x.sql.bak",
    "amigrations/a.py",
    "migrations/a.tsx",
    "x.tf1",
    "b.tofu.json",
    "x.yaaml",
    "x.yml.old",
    "aDockerfile",
    "DockerfileDev",
    ".dockerfile",
    "x/.dockerfile",
    "base.dockerfile.old",
  ])
    expect(INFRA.test(path), path).toBe(false);
  check("notes.txt", "", "DROP POLICY old");
});
it("limits rollback markers to declarations", () => {
  for (const marker of [
    "--down",
    "  --  +goose  Down",
    "-- migrate:down",
    "def  down",
    "def  downgrade():",
    "exports.down  =",
    "export  async  function  down()",
    "export function down (",
    "async  down()",
    "down:",
    "down  (",
  ]) {
    check("migration/x.js", "", "up()\n" + marker + "\ndropUnique()");
  }
  for (const prefix of [
    "downstream",
    "def downstream",
    "-- downsize",
    "// exports.down =",
    "exportsXdown =",
    "-- + down",
    "defdown",
    "asyncdown()",
    "let down =",
  ])
    check("versions/x.ts", "", prefix + "\ndropCheck()", [2, "migration → dropCheck"]);
});
it("recognizes spaced SQL, preserves exact severity and ignores comments and old statements", () => {
  const old = "DROP POLICY old ON t;";
  check(
    "db.sql",
    old,
    "/* DROP POLICY a\n */\n  // DROP POLICY\n  # DROP POLICY\n  " +
      old +
      "  \nDISABLE  ROW  LEVEL  SECURITY;\nGRANT  ALL  ON t  TO  PUBLIC;\nGRANT ALLY ON t TO PUBLIC;\nDROP  NOT  NULL;\nDROP  FOREIGN  KEY id;\nDROP POLICY new ON t;",
    [6, "migration → DISABLE ROW LEVEL SECURITY", "high"],
    [7, "migration → GRANT ALL ON t TO PUBLIC", "high"],
    [8, "migration → GRANT ALLY ON t TO PUBLIC"],
    [9, "migration → DROP NOT NULL"],
    [10, "migration → DROP FOREIGN KEY"],
    [11, "migration → DROP POLICY"]
  );
  check(
    "x.sql",
    "",
    "GRANT SELECT; REVOKE SELECT TO PUBLIC; xDROP POLICY; DROP POLICYX; /* DROP POLICY */ SELECT 'DROP NOT NULL';"
  );
  check(
    "versions/x.py",
    "",
    "op.execute('DROP  POLICY old')\nop.alter_column('t', 'x', nullable  =  True)",
    [1, "migration → DROP POLICY"],
    [2, "migration → alter_column('t', 'x', nullable = True"]
  );
});
it("scopes replacement constraints to the same table", () => {
  const sql = 'ALTER  TABLE  "app.Users" DROP  FOREIGN  KEY id;';
  for (const add of [
    "ADD  CONSTRAINT  fk",
    "ADD  FOREIGN KEY  fk",
    "ADD UNIQUE(id)",
    "ADD CHECK  (id)",
    "DROP  COLUMN id",
  ])
    check("db.sql", "", sql + " ALTER TABLE app.users " + add);
  check("db.sql", "", "DROP TABLE other;\n" + sql + " ALTER TABLE app ADD CONSTRAINT fk; DROP TABLE app.User;", [
    2,
    "migration → DROP FOREIGN KEY",
  ]);
  check("db.sql", "", "DROP POLICY old ON t; CREATE  POLICY new ON t;");
  check("db.sql", "", "DROP POLICY old ON t; ADD UNIQUE(id);", [1, "migration → DROP POLICY"]);
  check("db.sql", "", "DROP CONSTRAINT c; CREATE POLICY old ON t;", [1, "migration → DROP CONSTRAINT"]);
});

const block = 'resource  "db"  "prod"  {\n';
it("tracks old and new offsets separately across resource and data blocks", () => {
  const data = 'data "db" "prod"{\n';
  check(
    "main.tofu",
    block + "encrypted=true\n}\n" + data + "backup_retention_days=20\n}",
    data + 'acl="public-read"\n}\n\n' + block + "publicly_accessible  =  true\n}",
    [2, "db.prod encrypted → disabled", "high"],
    [6, "db.prod restricted → publicly_accessible  =  true", "high"],
    [5, "data.db.prod backup_retention_days → disabled", "high"],
    [2, 'data.db.prod restricted → acl="public-read"', "high"]
  );
  check("main.tf", block + "encrypted=true\n}", data + "}");
  check(
    "main.tf",
    block + 'unencrypted=true\nversioning {status="Enabled"}\n}',
    block + "versioning {enabled=true}\n}"
  );
  check("main.tf", block + "encrypted=true\n}", "");
});
it("identifies only new public access outside egress", () => {
  for (const value of [
    'acl  =  "public-read-write"',
    'actions  =  [  "*"',
    'Action": "*"',
    'Resource"  :  [  "*"',
    'resources="*"',
    "0.0.0.0/0",
    "::/0",
    "publicly_accessible=true",
  ]) {
    const open = block + '  egress  { cidr="::/0" }\n' + value + "\n}";
    check("x.tf", block + "}", open, [3, "db.prod restricted → " + value, "high"]);
    check("x.tf", open, open);
    check("x.tf", block + "}", block + 'type  =  "egress"\n' + value + "\n}");
  }
  for (const v of [
    'egress{cidr="::/0"}',
    'myacl="public-read"',
    'acl="public-"',
    "notpublicly_accessible=true",
    'inactions="*"',
    'subresource="*"',
    'actions="read"',
    'resource="abc"',
    "0X0.0.0/0",
  ])
    check("x.tf", block + "}", block + v + "\n}");
  check("x.tf", "", block + "::/0\n}");
});
it("matches named documents after reordering", () => {
  const a = "kind: Pod\nmetadata:  name:  api-1\n",
    b = "kind: Pod\nmetadata:  name:  api-2\n";
  check(
    "x.yml",
    a + "limits:\n---  \n" + b + "runAsNonRoot:  true",
    b + "hostPID: true\n---  \n" + a + "limits:",
    [7, "runAsNonRoot:  true → removed"],
    [3, "hostPID: disabled → true", "high"]
  );
  check("x.yaml", a + "limits:", b + "hostPID: true");
  check("x.yaml", "kind: Pod\nlimits:", "kind: Pod\n---\nkind: Pod");
  check("x.yaml", "unkind: Pod\nlimits:", "hostPID: true");
});
it("handles capability lists and compact flow values", () => {
  for (const drop of ["drop:  -  'SYS_ADMIN", 'drop:["ALL', "drop: -ALL", "drop: [ALL"]) {
    check(
      "x.yaml",
      "securityContext:\n" + drop + "\nreadOnlyRootFilesystem:  true\nallowPrivilegeEscalation:  false",
      "securityContext:\nprivileged: true",
      [3, "readOnlyRootFilesystem:  true → removed"],
      [4, "allowPrivilegeEscalation:  false → removed"],
      [2, drop + " → removed"],
      [2, "privileged: disabled → true", "high"]
    );
  }
});
it("checks only final-stage users, including root groups", () => {
  const from = "FROM  alpine\n",
    base = from + "USER  build\n" + from;
  for (const root of ["root", "0", "root:wheel", "0:0"]) {
    check("ci/Dockerfile.dev", base + "USER  app:staff", base + "RUN id\nUSER  " + root, [
      5,
      "USER app:staff → " + root,
    ]);
    check("ci/Dockerfile", base + "USER " + root, from);
  }
  check("base.dockerfile", base + "USER  app", from, [4, "USER app → removed"]);
  check("Dockerfile", base, from + "USER root");
  check("Dockerfile", from + "USER rootless", base + "USER 1000");
  check("Dockerfile", from + "USER app", "USER root");
  check("Dockerfile", "USER app", from + "USER root");
});
it("requires a remaining download for checksum regressions", () => {
  for (const sum of ["sha512sum  --check", "sha256sum  -c", "--checksum=sha256:a"]) {
    const before = "FROM alpine\nRUN wget x\nRUN " + sum;
    for (const command of ["curl", "wget", "ADD"])
      check("Dockerfile", before, "FROM alpine\n" + command + " x", [3, "download checksum → removed"]);
    for (const cmd of ["RUN mycurl", "RUN wget2", "RUN curl x && sha256sum -c"])
      check("Dockerfile", before, "FROM alpine\n" + cmd);
  }
});
