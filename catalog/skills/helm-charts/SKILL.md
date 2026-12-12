---
description: Author maintainable Helm charts with clean helpers, schema validation, upgrade hooks, and template tests
profile: standard
languages: helm
tags: helm, kubernetes, devops, deploy
---

# Helm charts

Use when creating, modifying, or upgrading Kubernetes Helm charts and values files.

## Templates and values
- Keep `values.yaml` self-documented with safe defaults, and add `values.schema.json` to reject invalid types or missing required fields before rendering.
- Share label, selector, and naming helpers in `_helpers.tpl` and never mutate `spec.selector.matchLabels` on existing Deployments across upgrades.
- Quote rendered string fields (`{{ .Values.tag | quote }}`) and use `toYaml` + `nindent` for nested maps and lists.

## Hooks and rollouts
- Include `checksum/config: {{ include (print $.Template.BasePath "/configmap.yaml") . | sha256sum }}` on pod templates when config changes must trigger rolling restarts.
- Add `NOTES.txt` instructions and lightweight `helm.sh/hook: test` smoke pods for release verification.
- Separate environment overrides into `values-staging.yaml` / `values-prod.yaml` outside templates.

## Verify
Run `helm lint --strict`, `helm template` with each environment values file, and `helm diff upgrade` if targeting a live cluster.
