---
description: Swift testing conventions
profile: standard
globs: **/*Tests.swift, Tests/**/*.swift
---

# Swift Testing

- Use Swift Testing (`@Test`, `#expect`, `#require`) or `XCTest` consistently with value-based assertions instead of optional chaining silently skipping checks.
- Inject protocol-backed services and mocked `URLProtocol` handlers instead of real network requests or `Task.sleep` timings.
- Isolate `UserDefaults` / Keychain wrappers per suite and mark async actor/main-thread UI tests explicitly (`@MainActor`).
- Never leave force unwraps (`!`) unchecked in setup when `XCTUnwrap` or `#require` gives a clear failure line.
