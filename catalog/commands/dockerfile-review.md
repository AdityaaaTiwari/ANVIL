---
description: Audit Dockerfiles for layer caching, non-root runtime, image size and secret safety
argument-hint: [Dockerfile path]
profile: standard
---

# /dockerfile-review
Act as the ANVIL **devops-engineer** agent and apply the **docker-best-practices** skill to `$ARGUMENTS`. Verify multi-stage builds, `.dockerignore` coverage, unprivileged runtime `USER`, exec-form signals and zero embedded secrets.
