---
description: Build minimal, fast, reproducible container images with multi-stage builds, cache mounts, and OCI metadata
profile: standard
tags: docker, containers, devops, build
---

# Docker images

Use when writing or slimming down `Dockerfile` and `.dockerignore` files.

## Layering and build speed
- Start with a thorough `.dockerignore` (`.git`, `node_modules`, test fixtures, `.env*`, build outputs) to shrink build context transfers.
- Order instructions from least to most frequently changing: base image -> OS packages -> dependency manifests -> lockfile install -> application source -> build.
- Use BuildKit cache mounts (`--mount=type=cache,...`) for package manager caches instead of baking caches into image layers.

## Runtime image hygiene
- Use multi-stage builds so compilers, headers, and devDependencies never ship in the final `distroless`, `alpine`, or `slim` runtime stage.
- Create and switch to an unprivileged `USER` with explicit numeric UID/GID before `ENTRYPOINT`/`CMD`.
- Use JSON array (`exec`) form for `ENTRYPOINT` and `CMD` so `SIGTERM` reaches your process directly.

## Verify
Run `docker build`, inspect layer sizes with `docker history`, check non-root runtime with `docker run --rm --entrypoint id <image>`, and scan for CVEs.
