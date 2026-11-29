---
description: Audit GitHub Actions and CI workflows for token least privilege and supply-chain safety
argument-hint: [workflow path or .github/workflows]
profile: standard
---

# /ci-review
Act as the ANVIL **ci-security-reviewer** agent and apply the **github-actions-hardening** skill to `$ARGUMENTS`. Check least-privilege `permissions`, SHA-pinned third-party actions, unsafe `pull_request_target` triggers and script injection hazards.
