---
description: Build small, secure, fast and reproducible container images with multi-stage builds, cache mounts and non-root runtimes
profile: standard
languages: docker
tags: docker, containers, devops, build
---

# Docker best practices

Use when writing or slimming down a `Dockerfile` or `.dockerignore`.

## Layering and build speed
- Start with a thorough `.dockerignore` (`.git`, `node_modules`, test fixtures, `.env*`, build outputs) to shrink the build context.
- Order instructions from least to most frequently changing: base image -> OS packages -> dependency manifests -> lockfile install -> application source -> build.
- Use BuildKit cache mounts (`--mount=type=cache,...`) for package manager caches instead of baking caches into layers.

## Runtime image hygiene
- Pin base images by tag and digest; prefer `distroless`, `slim` or `alpine` runtime stages.
- Use multi-stage builds so compilers, headers and devDependencies never ship in the final stage.
- Create and switch to an unprivileged `USER` with a numeric UID/GID; use a read-only filesystem where possible.
- Never bake secrets into layers; use `--mount=type=secret` at build time or runtime environment.
- Use JSON array (`exec`) form for `ENTRYPOINT` and `CMD` so `SIGTERM` reaches your process directly.

## Verify
Run `docker build`, inspect layer sizes with `docker history`, check the runtime user with `docker run --rm --entrypoint id <image>`, and scan for CVEs.
