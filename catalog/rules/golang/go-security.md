---
description: Go security conventions
profile: standard
globs: **/*.go
---

# Go Security

- Pass process arguments explicitly via `exec.CommandContext(ctx, bin, arg1, arg2)`—never invoke `sh -c` with user-controlled strings.
- Use `crypto/rand` (never `math/rand`) for security tokens/nonces and `crypto/subtle.ConstantTimeCompare` for HMAC/secret verification.
- Use `html/template` instead of `text/template` for HTML rendering, and `$1` / `?` placeholders for all SQL queries.
- Set `http.Server` timeouts and validate redirect/webhook/outbound URLs (blocking loopback and cloud metadata ranges) to stop Slowloris and SSRF.
