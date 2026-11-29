---
description: Kotlin testing conventions
profile: standard
globs: **/*Test.kt, **/*Tests.kt, **/*Spec.kt, src/test/**/*.kt
---

# Kotlin Testing

- Use `runTest` from `kotlinx-coroutines-test` with virtual time instead of `runBlocking` and real `delay`.
- Inject `CoroutineDispatcher` and fakes via constructors rather than hardcoding `Dispatchers.IO`.
- Use backtick descriptive test names selectively for readability and test exhaustive sealed-state transitions cleanly.
- Assert collected `StateFlow` / `Flow` emissions deterministically (for example with Turbine) instead of timing guesses.
