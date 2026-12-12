---
description: Instrument mobile apps with symbolicated crash reporting, privacy-safe breadcrumbs, and release health gating
profile: standard
languages: android, swift, dart, react
tags: mobile, observability, ios, android
---

# Mobile crash reporting

Use when integrating Sentry, Crashlytics, Bugsnag, or custom telemetry into iOS, Android, React Native, or Flutter apps.

## Symbolication and context
- Upload iOS `.dSYM` files, Android R8 `mapping.txt` / native symbols, and React Native/Flutter sourcemaps automatically in the release CI step tagged with exact app `release` + `dist`/`versionCode` builds.
- Attach structured state breadcrumbs cleanly (screen navigation, trimmed API status codes, offline state, memory warnings) while scrubbing tokens, emails, form inputs, and authorization headers before leaving the device.
- Track fatal crashes alongside Android ANRs and iOS app hangs/OOMs so silent UI freezes stay visible.

## Release health
- Monitor **crash-free user** and **crash-free session** percentages per release version during staged rollouts, halting rollouts automatically if regressions breach thresholds (e.g., `< 99.5%`).
- Deduplicate noise cleanly with deterministic issue grouping and alert on **newly introduced** regressions rather than legacy OS bugs.

## Verify
Trigger a controlled non-fatal/test crash on a release-minified build in staging and confirm the uploaded dashboard stack trace renders readable file names and line numbers with zero leaked PII.
