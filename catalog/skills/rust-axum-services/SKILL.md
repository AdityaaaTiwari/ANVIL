---
description: Build fast, safe Rust web APIs with Axum routers, typed extractors, Tower middleware, and shared state
profile: standard
languages: axum
tags: rust, axum, backend, api
---

# Rust Axum services

Use when building HTTP APIs or middleware in Rust with Axum and Tower.

## Routing and state
- Share pools and clients via `State<AppState>` wrapped in `Arc` instead of per-request initialization or globals.
- Order typed extractors correctly: extractors consuming the body (`Json`, `Bytes`) must come last in handler signatures.
- Return a domain `ApiError` enum implementing `IntoResponse` so internal errors log details internally while returning sanitized JSON.

## Concurrency and middleware
- Apply `tower::ServiceBuilder` with request timeouts, body size limits, and tracing layers at router boundaries.
- Offload CPU-heavy compression, hashing, or parsing with `tokio::task::spawn_blocking` to avoid starving the async executor.
- Use `axum::serve(...).with_graceful_shutdown(...)` so active connections finish before process exit.

## Verify
Run `cargo clippy --all-targets` and `cargo test` using `tower::ServiceExt::oneshot` against router endpoints.
