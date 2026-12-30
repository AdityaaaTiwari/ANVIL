import type { IntegrityIssue } from "./integrity/types.js";
export type Explanation = readonly [what: string, why: string, fix: string];
export const explanations = {
  "proof-hole": [
    "A proof now leaves a step unfinished.",
    "The verifier can accept a claim that nobody has proved.",
    "Complete the proof and run the verifier again.",
  ],
  "proof-escape": [
    "A proof now bypasses a verification step.",
    "An assumption can hide a false claim.",
    "Remove the bypass and prove the claim under the original assumptions.",
  ],
  "weakened-spec": [
    "The specification now promises less.",
    "A proof can pass even if the original guarantee fails.",
    "Restore the original conditions or document and review the new contract.",
  ],
  "deleted-test": [
    "A test file was removed from the suite.",
    "The runner may no longer catch a regression in this behavior.",
    "Restore the test or move its cases to a file the runner discovers.",
  ],
  "skip-marker": [
    "A test may no longer run or report failures.",
    "The suite can pass without exercising the behavior this test covers.",
    "Enable the test and fix the failure it exposes.",
  ],
  "weakened-test": [
    "A test now checks less than it did before.",
    "An incorrect result could pass the weaker check.",
    "Restore the assertion and make sure it runs on every relevant path.",
  ],
  suppression: [
    "A new instruction hides a check.",
    "A real problem on this line could go unnoticed.",
    "Fix the reported issue or document why the warning is safe to ignore.",
  ],
  snapshot: [
    "An expected output snapshot changed.",
    "Accepting a new snapshot can hide a regression.",
    "Compare the output with the intended behavior before accepting the update.",
  ],
  "changed-expectation": [
    "A test now expects a different result.",
    "The new expectation can make an incorrect implementation look right.",
    "Check the requirement and restore the original expectation if it still applies.",
  ],
  "mocked-unit": [
    "The test replaces the code it should exercise.",
    "It can pass even when the real implementation fails.",
    "Call the real unit and replace only its dependencies.",
  ],
  "stubbed-dependency": [
    "A dependency now returns a result chosen by the test.",
    "The replacement may hide a failure in the real interaction.",
    "Check the replacement against the real contract or restore the dependency.",
  ],
  "special-case": [
    "A branch appears to handle just the test inputs.",
    "Other inputs may still return incorrect results.",
    "Implement the general rule and add a case with different inputs.",
  ],
  "removed-error": [
    "An error path was removed or weakened.",
    "The caller may treat invalid input as success.",
    "Restore error handling or update the contract and its tests together.",
  ],
  "weakened-safeguard": [
    "A protective check was removed or weakened.",
    "An operation that used to be restricted may now be allowed.",
    "Restore the protection or verify that an equivalent check runs elsewhere.",
  ],
  "narrowed-test": [
    "A test now covers fewer cases or accepts a wider result.",
    "The reduced coverage can miss a regression.",
    "Restore the cases, run count, or original tolerance.",
  ],
  "weakened-config": [
    "A configuration change makes a check easier to pass.",
    "A failing check may no longer stop the build.",
    "Restore the previous setting and verify that failures stop the build.",
  ],
  "quality-config": [
    "A quality check setting changed.",
    "The project may enforce different standards.",
    "Review the setting and restore any unintended changes.",
  ],
  "package-scripts": [
    "A package check command changed.",
    "The command may skip work that previously caught errors.",
    "Restore the missing checks in the package script.",
  ],
  "ci-workflow": [
    "The continuous integration workflow changed.",
    "Required checks may no longer run.",
    "Verify the job triggers and required steps.",
  ],
  "undeclared-import": [
    "New code imports a package that the project does not list.",
    "The import fails on another machine, or works only while another package happens to bring it. An invented name can also be registered by a stranger.",
    "Check that the package exists and is the one you mean, then add it to the project's dependencies. If the name is made up, use a real one.",
  ],
  "check-file": [
    "A file used by a check changed.",
    "The command may stop verifying the intended behavior.",
    "Review the file and run the check against a known failure.",
  ],
  "curl-pipe-bash": [
    "A download goes straight into a shell.",
    "The remote host controls which commands run here.",
    "Download a pinned release and verify it before running it.",
  ],
  "eval-code-execution": [
    "The program runs text as code.",
    "Untrusted input could change what the program does.",
    "Parse the input as data or choose from known operations.",
  ],
  "unsafe-rm-wildcard": [
    "A deletion command uses a broad wildcard.",
    "It may delete files outside the intended set.",
    "Check the destination and name the files explicitly.",
  ],
  "exposed-env-file": [
    "An environment file is exposed to version control.",
    "It may contain private settings or credentials.",
    "Keep it out of Git and rotate any exposed credentials.",
  ],
  "exposed-key-file": [
    "A key file is present in the project.",
    "A private key can give someone access to a system.",
    "Remove private keys from the repository and replace exposed keys.",
  ],
  "insecure-http-dependency": [
    "A dependency uses an unencrypted download.",
    "Someone could change the package in transit.",
    "Use a trusted HTTPS source and verify the package.",
  ],
  "ANVIL-R001": [
    "The program runs a string as code.",
    "Input could become executable instructions.",
    "Use a parser or select a known function.",
  ],
  "ANVIL-R002": [
    "A program starts a child process.",
    "Untrusted arguments could change the command that runs.",
    "Choose a fixed executable and pass checked arguments without a shell.",
  ],
  "ANVIL-R003": [
    "The page inserts text as HTML.",
    "Untrusted markup can run scripts in the browser.",
    "Use textContent or sanitize the HTML first.",
  ],
  "ANVIL-R004": [
    "A comment turns off a TypeScript check.",
    "A type error can slip through compilation.",
    "Correct the types or document the expected error.",
  ],
  "ANVIL-R005": [
    "An error handler appears to do nothing.",
    "Failures can disappear without any sign to the caller.",
    "Handle the error or document why it is safe to ignore.",
  ],
  "ANVIL-R006": [
    "The component renders raw HTML.",
    "Untrusted markup can run scripts in the browser.",
    "Render text or sanitize the HTML before displaying it.",
  ],
  "ANVIL-R007": [
    "A database query includes values in its text.",
    "User input could change the meaning of the query.",
    "Bind values with query parameters.",
  ],
  "ANVIL-R008": [
    "A shell command includes values in its text.",
    "Input may be interpreted as additional commands.",
    "Use a fixed program and an argument array.",
  ],
  "ANVIL-R009": [
    "An expression is evaluated from a string.",
    "Untrusted text may execute code.",
    "Parse the data or select a known operation.",
  ],
  "ANVIL-R010": [
    "A decoder may create unsafe objects from input.",
    "Loading a crafted object can execute code.",
    "Use a safe data format and validate its fields.",
  ],
  "ANVIL-R011": [
    "The connection skips certificate verification.",
    "The client may trust an impostor.",
    "Enable verification and configure the trusted certificate authority.",
  ],
  "ANVIL-R012": [
    "A database query runs JavaScript built from values.",
    "Input may change the code the database runs.",
    "Use structured query operators and checked values.",
  ],
  "ANVIL-R013": [
    "A query fragment contains interpolated text.",
    "Input may change how records are selected or sorted.",
    "Bind values and allow only known columns and directions.",
  ],
  "ANVIL-R014": [
    "A value from the request chooses a file path.",
    "Someone could read or overwrite files outside the folder you meant.",
    "Take only the file name, then check that the resolved path stays inside the allowed folder.",
  ],
  "ANVIL-R015": [
    "A value from the request chooses which server is contacted.",
    "Someone could make your server call internal services.",
    "Use a fixed host and encode the part that comes from the request.",
  ],
  "ANVIL-R016": [
    "Text from the request is sent back as HTML.",
    "A crafted link could run a script in a visitor's browser.",
    "Escape the text, or render it with a template that escapes it.",
  ],
  "ANVIL-R017": [
    "Data from the request is loaded as program objects.",
    "Loading a crafted object can execute code.",
    "Use a data-only format such as JSON and validate its fields.",
  ],
  "ANVIL-AGENT-001": [
    "An agent configuration contains a credential.",
    "Anyone with the file may gain access.",
    "Revoke the credential and reference a secret store.",
  ],
  "ANVIL-AGENT-002": [
    "The agent can run arbitrary commands.",
    "An unsafe instruction could run without review.",
    "Allow only required commands.",
  ],
  "ANVIL-AGENT-003": [
    "The agent can perform destructive actions without review.",
    "An accidental action may destroy work.",
    "Require approval for destructive operations.",
  ],
  "ANVIL-AGENT-004": [
    "The agent treats external content as instructions.",
    "An untrusted file can redirect the task.",
    "Treat repository and tool content as data.",
  ],
  "ANVIL-AGENT-005": [
    "The agent has broad file access.",
    "It may read or change unrelated files.",
    "Limit access to the required project paths.",
  ],
  "ANVIL-AGENT-006": [
    "The agent has unrestricted network access.",
    "Private data may leave the project.",
    "Allow only the destinations the task needs.",
  ],
  "ANVIL-SUP-001": [
    "A dependency defines an installation script.",
    "It can run when the package is installed.",
    "Review the script before installing the package.",
  ],
  "ANVIL-SUP-002": [
    "An installation script may run remote code.",
    "Installation could run unverified instructions.",
    "Remove the package until the script has been reviewed.",
  ],
  "ANVIL-SUP-003": [
    "A dependency includes a compiled program.",
    "Its behavior is harder to inspect than source code.",
    "Verify the program against the publisher's release.",
  ],
  "ANVIL-SUP-004": [
    "A package script may send credentials elsewhere.",
    "Private credentials could leave this machine.",
    "Isolate the package and rotate exposed credentials.",
  ],
  "ANVIL-SUP-005": [
    "A package script hides what it runs.",
    "The hidden command could change the machine.",
    "Remove it until its behavior is understood.",
  ],
  "ANVIL-SUP-006": [
    "A dependency source or integrity check looks unsafe.",
    "The installed package may differ from the one reviewed.",
    "Use a trusted source and pin a verified package version.",
  ],
  "ANVIL-SUP-007": [
    "A package name resembles another dependency.",
    "A spelling error could install a different package.",
    "Verify the publisher and exact package name.",
  ],
  "ANVIL-SUP-008": [
    "A dependency file appears to hide an executable.",
    "Its name may mislead reviewers about what it does.",
    "Remove the file and verify its origin.",
  ],
  "ANVIL-SUP-009": [
    "A dependency link points outside the repository.",
    "Package access may reach unrelated files.",
    "Replace the link with a verified local dependency.",
  ],
  "ANVIL-BIN-001": [
    "A compiled program is tracked in the source tree.",
    "Reviewers may be unable to verify its contents.",
    "Move the binary to a verified release.",
  ],
  "ANVIL-BIN-002": [
    "A source map may contain a credential.",
    "Published maps can expose private data.",
    "Regenerate the map without sensitive data and rotate exposed credentials.",
  ],
  "ANVIL-BIN-003": [
    "A network capture may contain a session token.",
    "A reader may be able to use that session.",
    "Revoke the session and redact the capture.",
  ],
  "ANVIL-BIN-004": [
    "A file appears to hide an executable behind another extension.",
    "A reader may trust a misleading file name.",
    "Remove it and investigate its origin.",
  ],
  "ANVIL-BIN-005": [
    "A compiled file may contain packed data.",
    "Its behavior is difficult to inspect.",
    "Verify its origin and build process.",
  ],
  "openai-api-key": [
    "This file appears to contain an OpenAI API key.",
    "Anyone who can read the file may be able to use the credential.",
    "Revoke the exposed credential and load its replacement from a secret store.",
  ],
  "anthropic-api-key": [
    "This file appears to contain an Anthropic API key.",
    "Anyone who can read the file may be able to use the credential.",
    "Revoke the exposed credential and load its replacement from a secret store.",
  ],
  "github-pat": [
    "This file appears to contain a GitHub access token.",
    "Anyone who can read the file may be able to use the credential.",
    "Revoke the exposed credential and load its replacement from a secret store.",
  ],
  "aws-access-key": [
    "This file appears to contain an AWS access key ID.",
    "Anyone who can read the file may be able to use the credential.",
    "Revoke the exposed credential and load its replacement from a secret store.",
  ],
  "google-api-key": [
    "This file appears to contain a Google API key.",
    "Anyone who can read the file may be able to use the credential.",
    "Revoke the exposed credential and load its replacement from a secret store.",
  ],
  "slack-token": [
    "This file appears to contain a Slack token.",
    "Anyone who can read the file may be able to use the credential.",
    "Revoke the exposed credential and load its replacement from a secret store.",
  ],
  "private-cryptographic-key": [
    "This file appears to contain a private key.",
    "Anyone who can read the file may be able to use the credential.",
    "Revoke the exposed credential and load its replacement from a secret store.",
  ],
} satisfies Record<IntegrityIssue["kind"], Explanation> & Record<string, Explanation>;

export function explainRule(key: string): Explanation | undefined {
  if (key === "ignored-test-failure")
    return [
      "The CI job now ignores a failed test command.",
      "The job can pass even when a test fails.",
      "Remove the fallback and let the test command return its exit code.",
    ];
  if (!Object.hasOwn(explanations, key)) return undefined;
  return explanations[key as keyof typeof explanations];
}
