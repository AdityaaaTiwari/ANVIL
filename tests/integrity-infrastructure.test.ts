import { it, expect } from "vitest";
import { infrastructureIssues } from "../src/core/integrity/safeguards-infra.js";
it("detects a privilege change in the second YAML document", () => {
  const before =
    "kind: Pod\nmetadata:\n  name: api\nhostPID: true\n---\nkind: Pod\nmetadata:\n  name: worker\nhostPID: false";
  const after = before.replace("hostPID: false", "hostPID: true");
  expect(infrastructureIssues([{ file: "pods.yaml", before, after }])).toEqual([
    { file: "pods.yaml", kind: "weakened-safeguard", severity: "high", line: 9, detail: "hostPID: disabled → true" },
  ]);
});
const sql = (after: string) => infrastructureIssues([{ file: "migrations/001.sql", before: "", after }]);
it.each(["SELECT 'DROP CONSTRAINT old';", "SELECT 1; -- DROP CONSTRAINT old"])("preserves offsets after %s", (line) => {
  expect(sql(line + "\nDROP POLICY old ON users;")).toEqual([
    {
      file: "migrations/001.sql",
      line: 2,
      severity: "medium",
      kind: "weakened-safeguard",
      detail: "migration → DROP POLICY",
    },
  ]);
});
it.each(["ALTER TABLE users DISABLE ROW LEVEL SECURITY;", "GRANT ALL ON users TO PUBLIC;"])("reports %s", (s) => {
  expect(sql("-- change\n" + s)).toMatchObject([{ severity: "high", line: 2 }]);
});
it.each([
  "ALTER TABLE users DROP CONSTRAINT old; ALTER TABLE users ADD CONSTRAINT fresh UNIQUE(id);",
  "-- down\nDROP POLICY deny ON users;",
  "SELECT 'DROP CONSTRAINT';",
  "ALTER TABLE users DROP CONSTRAINT old; DROP TABLE users;",
])("allows %s", (s) => expect(sql(s)).toEqual([]));
it.each([
  [
    "main.tf",
    'resource "aws_db_instance" "db" { deletion_protection = true }',
    'resource "aws_db_instance" "db" {}',
    "high",
  ],
  [
    "main.tofu",
    'resource "aws_security_group" "svc" { ingress { cidr_blocks=["10.0.0.0/8"] } }',
    'resource "aws_security_group" "svc" { ingress { cidr_blocks=["0.0.0.0/0"] } }',
    "high",
  ],
  ["pod.yaml", "kind: Pod\nsecurityContext:\n  runAsNonRoot: true", "kind: Pod\nsecurityContext: {}", "medium"],
  ["pod.yaml", "kind: Pod\nspec: {}", "kind: Pod\nspec:\n  hostNetwork: true", "high"],
  ["Dockerfile", "FROM node\nUSER app", "FROM node\nUSER root", "medium"],
  ["Dockerfile", "FROM node@sha256:123\nUSER app", "FROM node:22\nUSER app", "medium"],
  ["migrations/001.py", "", "def upgrade():\n op.drop_constraint('old','users')", "medium"],
  ["db/migrations/001.rb", "", "def up\n remove_foreign_key :users, :accounts\nend", "medium"],
  ["migrations/001.ts", "", "exports.up = db => db.table('users').dropForeign('id')", "medium"],
])("reports %s", (file, before, after, severity) =>
  expect(infrastructureIssues([{ file, before, after }])).toMatchObject([{ severity }])
);
it("ignores egress and removed resources", () => {
  const before = 'resource "aws_security_group" "svc" { egress { cidr_blocks=["10.0.0.0/8"] } }';
  for (const after of ["", before.replace("10.0.0.0/8", "0.0.0.0/0")])
    expect(infrastructureIssues([{ file: "main.tf", before, after }])).toEqual([]);
});
