export interface IntegrityIssue {
  kind:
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
    | "quality-config"
    | "package-scripts"
    | "ci-workflow"
    | "check-file";
  file: string;
  detail: string;
}

export interface ChangedFile {
  status: string;
  file: string;
  from?: string;
}
