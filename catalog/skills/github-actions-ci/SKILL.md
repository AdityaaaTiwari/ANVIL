---
description: Design fast, reliable GitHub Actions workflows with caching, concurrency groups, matrix jobs, and path filters
profile: standard
languages: github-actions
tags: ci, github-actions, devops, automation
---

# GitHub Actions CI

Use when creating or optimizing `.github/workflows/*.yml` CI/CD pipelines.

## Speed and cost
- Configure `concurrency: { group: "${{ github.workflow }}-${{ github.ref }}", cancel-in-progress: true }` on PR branches so superseded pushes do not queue stale runners.
- Use language setup actions' built-in dependency caches (`cache: 'npm'`, `cache: 'pip'`, `Swatinem/rust-cache`) keyed on lockfiles.
- Use `paths` / `paths-ignore` or `dorny/paths-filter` carefully — never skip required status checks needed by branch protection rules.

## Workflow structure
- Set explicit `timeout-minutes` on every job (for example 10–20 min) so hung tests fail fast instead of burning 6 hours of runner quota.
- Extract repeated setup sequences into local composite actions (`.github/actions/`) or `workflow_call` reusable workflows.
- Upload test reports, SARIF files, or coverage logs with `if: always()` for fast failure debugging.

## Verify
Validate workflow syntax with `actionlint`, test trigger conditions on a draft PR, and confirm all required checks report on commit status.
