---
description: Ruby testing conventions
profile: standard
globs: **/*_spec.rb, **/*_test.rb, spec/**/*.rb, test/**/*.rb
---

# Ruby Testing

- Keep specs focused on public behavior with flat `context` blocks; prefer `let` / explicit factories over mutable shared globals.
- Stub outbound HTTP calls cleanly (WebMock/VCR) and freeze clocks (`travel_to` / `Timecop`) rather than relying on network calls or sleeps.
- Cover validations, authorization failures, and transaction rollbacks without breaking test isolation across database runs.
- Keep system/browser specs sparse and focused on critical user flows; test domain logic in fast model/service specs.
