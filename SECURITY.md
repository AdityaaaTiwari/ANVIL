# Security Policy

ANVIL takes security seriously. As a local-first engineering workbench that inspects repositories, parses dependencies, and executes verification scripts, maintaining strong security boundaries is essential.

## Supported Versions

Only the latest minor release line receives security updates. We strongly encourage all users to keep their installation updated.

| Version | Supported |
|:-------:|:---------:|
| 3.6.x   | ✅ Yes     |
| < 3.6.0 | ❌ No — upgrade to 3.6.0 or later (3.6.0 notices weakened tests in AVA, tape and Chai, where earlier versions said nothing; its secret scan reads every file, while earlier versions stopped after 2,000 without saying so; its pre-commit hook compares tests with their earlier versions, and so does the GitHub Action without a `since` input; Guard in 3.5.0 asks before commands that earlier versions let through, such as `find . -delete` and sending a secret file to another machine; 3.4.1 checks files that earlier versions could leave out, for example names outside ASCII; in 3.4.0 `anvil prove` could report a pass when no test had run; 3.3.0 compares each test with its earlier version, so a test that no longer runs or checks less is noticed without a known pattern; 3.2.0 compares a branch with the policy of its base, so a change can no longer switch off the check that reviews it, and reads diffs as text whatever `.gitattributes` says; 3.1.0 compares file identity as exact 64-bit values on Windows, so a swapped permission policy cannot pass as the original; 3.0.0 runs the test-integrity check for `gate --since` and the Action's `since` input, which earlier versions skipped; 2.10.0 follows request values through records, data classes and Rails scopes; 2.9.0 follows request values through helper calls and across files to SQL, shell and eval calls; 2.8.0 adds a NoSQL injection rule and skips commented-out code; 2.7.0 follows SQL and shell strings across lines and through local variables and catches dead assertions; 2.6.0 adds injection rules for Python, Go, Java, Kotlin, C#, Ruby and PHP and keeps `agent-security` exiting 2 on critical findings; 2.5.0 makes Guard deny a root delete inside command substitution; 2.4.0 fixed a Guard fail-open on malformed hook input and a Windows file-swap race) |

### Supported runtimes

| Component | Supported |
|---|---|
| Node.js | 22 and 24 (tested on Linux, macOS and Windows in CI) |
| TypeScript (runtime dependency) | 5.8.3 or later, and 6.x. TypeScript 7 is not supported yet because ANVIL uses the compiler API. |

## Verifying a Release

Every release is built and published by GitHub Actions from a tagged commit, never from a laptop:

- **npm provenance:** the npm package is published with `--provenance`, which links it to the exact workflow run and commit. Check it with `npm audit signatures` in a project that installs ANVIL, or on the package's npm page.
- **Build attestations:** the release tarball and SBOM carry GitHub build-provenance attestations. Verify a download with `gh attestation verify anvil-engineering-workbench-<version>.tgz --repo AdityaaaTiwari/ANVIL`.
- **Signed provenance bundle:** each release also ships the Sigstore bundle for those attestations (`anvil-engineering-workbench-<version>.sigstore.json`, and the same bundle as `.intoto.jsonl`), so you can verify offline without querying GitHub: `gh attestation verify anvil-engineering-workbench-<version>.tgz --repo AdityaaaTiwari/ANVIL --bundle anvil-engineering-workbench-<version>.sigstore.json`.
- **SBOM:** each GitHub release includes a CycloneDX SBOM (`anvil-engineering-workbench-<version>.cdx.json`) listing every runtime dependency.
- **Checksums:** `SHA256SUMS.txt` in each release; run `sha256sum -c SHA256SUMS.txt` next to the downloaded files.
- **OpenSSF Scorecard:** the repository is scored weekly; see the badge in the README.

These apply to releases made after this policy was added; older releases may only have the npm provenance.

## Reporting a Vulnerability

If you believe you have discovered a security vulnerability in ANVIL, **please do not disclose it publicly or open a public GitHub issue.**

### Preferred Method: GitHub Private Vulnerability Reporting
Please submit a private advisory through GitHub:
👉 **[Open a Security Advisory on GitHub](https://github.com/AdityaaaTiwari/ANVIL/security/advisories/new)**

This ensures your report is received securely and confidentially by the maintainers without exposing other users to risk.

### Alternative Method: Direct Security Email
If you are unable to use GitHub Security Advisories, send a detailed report to:
📧 **[m.g.atiwari28@gmail.com](mailto:m.g.atiwari28@gmail.com)**

Please include:
1. Description of the vulnerability and affected component (`cli`, `dashboard`, `mcp-server`, `cleaner`, `sandbox`, etc.).
2. Minimal steps to reproduce the issue (proof-of-concept repository or script).
3. Potential impact and severity assessment.
4. Any proposed remediations or patches.

## Response Timeline & SLA

ANVIL is maintained as open-source software by a solo maintainer. We provide best-effort response and remediation targets:
- **Initial Acknowledgment:** Best effort within **48–72 hours** of report receipt.
- **Triage & Severity Assessment:** Within **5–7 business days**, with confirmation of reproducer and severity score (CVSS).
- **Patch Development & Testing:** Targeted within **14–30 days** for critical/high vulnerabilities; within **60 days** for medium/low issues.
- **Public Disclosure:** Coordinated release with a GitHub Security Advisory and release note once the patch is available on npm.

> [!NOTE]
> GitHub Private Vulnerability Reporting is enabled in repository settings (`Settings > Code security and analysis > Private vulnerability reporting`) to facilitate confidential security disclosures.

## Dependency advisories

CI runs two audits on every pull request:

- `npm audit --audit-level=high --omit=dev` covers the packages that ship to users. Any high or critical advisory fails the build.
- `npm audit --audit-level=high` covers every dependency, including development and build tools such as Stryker, Vitest and TypeScript. These run in CI and in the release job, so a high or critical advisory fails the build here too.

Moderate and low advisories in development-only tools do not fail the build. They are reviewed when Dependabot or `npm audit` reports them. If a fixed version exists, we upgrade. If no fix exists, we confirm that the vulnerable code path is not reachable from ANVIL's use of the tool, and we upgrade as soon as a fix is published. As of 2.6.0, the only open items are moderate advisories in `minimatch`, `qs` and `typed-rest-client` in development tools (Stryker and the MCP SDK's dev server stack); `npm audit --omit=dev` reports none for what the npm package installs.

## Scope & Security Model

The following areas are in-scope for security review:
- **Sandbox Escapes:** Execution of arbitrary shell scripts outside of designated sandbox boundaries or container policies.
- **Local Dashboard Security:** DNS-rebinding attacks, host-header injection, or unauthorized external network access to the loopback dashboard server (`127.0.0.1`).
- **Path Traversal:** File access outside the intended project directory or workspace root via CLI options, dashboard APIs, or MCP protocol calls.
- **Secret & Credential Handling:** Unsanitized leakage of API keys, tokens, or environment variables in logs, traces, or public exports.
- **MCP Server Protocol:** Unauthorized mutations through read-only tools or injection via JSON-RPC inputs.

## Safe Harbor

We consider security research conducted in accordance with this policy to be authorized. We will not pursue legal action against researchers who:
- Make a good-faith effort to avoid privacy violations, data destruction, and service interruption.
- Give maintainers reasonable time to remediate vulnerabilities before public disclosure.
- Do not exploit a vulnerability beyond the minimum necessary to demonstrate its existence.

Thank you for helping keep ANVIL and the developer community safe.
