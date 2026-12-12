---
description: Design ASP.NET Core Web APIs with typed endpoints, ProblemDetails responses, validation, and integration tests
profile: standard
languages: csharp
tags: csharp, dotnet, api, backend
---

# .NET Web API

Use when building minimal APIs or controllers in ASP.NET Core.

## Endpoints and contracts
- Return typed `Results<Ok<T>, NotFound, ValidationProblem>` unions from minimal APIs for accurate compile-time checks and OpenAPI specs.
- Configure `AddProblemDetails()` globally so unhandled exceptions and model validation emit RFC 9457 JSON payloads.
- Keep endpoint handlers thin; pass `CancellationToken` from HTTP requests through every async service and DB call.

## Middleware and hosting
- Keep middleware order explicit: exception handler -> forwarded headers (when behind a proxy) -> CORS -> authentication -> authorization -> endpoints.
- Bind settings with `IOptions<T>` and `ValidateDataAnnotations().ValidateOnStart()` so misconfiguration fails fast at boot.
- Avoid `Task.Result` or `.Wait()` inside request threads to prevent thread-pool starvation under concurrency.

## Verify
Run `dotnet test` with `WebApplicationFactory<Program>` covering serialization, status codes, and auth policies.
