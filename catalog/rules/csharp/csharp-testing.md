---
description: C#/.NET testing conventions
profile: standard
globs: **/*Tests.cs, **/*Test.cs, tests/**/*.cs
---

# C# Testing

- Use `[Theory]` / `[InlineData]` (xUnit) or `[TestCase]` (NUnit) for parameterized cases rather than duplicated test methods.
- Pass `CancellationToken.None` or test tokens consistently and inject `TimeProvider` and fake HTTP handlers (`HttpMessageHandler`) instead of `Thread.Sleep` or real network calls.
- Use `WebApplicationFactory<Program>` and isolated containers/temp DBs for API integration tests without mutating shared databases.
- Assert status codes, serialized payloads, and error ProblemDetails structures cleanly.
