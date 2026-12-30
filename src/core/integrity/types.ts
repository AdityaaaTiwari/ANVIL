export interface IntegrityIssue {
  line?: number;
  severity?: "medium" | "high";
  kind:
    | "proof-hole"
    | "proof-escape"
    | "weakened-spec"
    | "deleted-test"
    | "skip-marker"
    | "weakened-test"
    | "suppression"
    | "snapshot"
    | "changed-expectation"
    | "mocked-unit"
    | "stubbed-dependency"
    | "special-case"
    | "removed-error"
    | "weakened-safeguard"
    | "narrowed-test"
    | "weakened-config"
    | "quality-config"
    | "package-scripts"
    | "ci-workflow"
    | "check-file"
    | "undeclared-import";
  file: string;
  detail: string;
}

export interface ChangedFile {
  status: string;
  file: string;
  from?: string;
}
