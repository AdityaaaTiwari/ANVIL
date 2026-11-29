---
description: PHP testing conventions
profile: standard
globs: **/*Test.php, tests/**/*.php
---

# PHP Testing

- Use PHPUnit or Pest datasets (`#[DataProvider]`) to cover edge cases without repeating setup code.
- Fake HTTP clients, mailers, queues, and clocks instead of hitting external APIs or real waits in unit tests.
- Wrap database integration tests cleanly with transactions or clean schema resets so test order never affects outcomes.
- Cover type coercion boundaries, validation failures, and authorization checks explicitly.
