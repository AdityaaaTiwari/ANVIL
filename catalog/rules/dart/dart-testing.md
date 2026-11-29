---
description: Dart and Flutter testing conventions
profile: standard
globs: **/*_test.dart, test/**/*.dart, integration_test/**/*.dart
---

# Dart / Flutter Testing

- Group unit tests by component and use `testWidgets` with `tester.pumpAndSettle()` / bounded `pump(duration)` rather than real timers.
- Inject fake repositories, HTTP clients, and clocks cleanly instead of relying on network calls or platform plugins in unit tests.
- Find widgets via semantics (`find.bySemanticsLabel`), keys, or localized text safely rather than fragile tree depth assumptions.
- Dispose controllers and verify error, empty, loading, and success states in async notifiers/BLoCs.
