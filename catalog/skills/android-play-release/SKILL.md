---
description: Ship safe Android Google Play releases with AAB signing, R8 mapping uploads, testing tracks, and staged rollouts
profile: standard
languages: android
tags: mobile, android, kotlin, release
---

# Android Play release

Use when configuring Android release builds, Gradle signing, Play Console publishing tracks, or rollout monitoring.

## Build integrity and signing
- Keep release keystore files and passwords solely in encrypted CI secrets or hardware/cloud KMS; let Google Play App Signing hold the distribution key while using a separate upload keystore.
- Build Android App Bundles (`.aab`, never debug `.apk`s) with `isMinifyEnabled = true`, `isShrinkResources = true`, and explicit ProGuard/R8 `-keep` rules for serialized DTOs/reflection models.
- Always archive and upload `mapping.txt` and native debug symbols to Play Console alongside the `.aab` so crash traces remain readable.

## Rollouts and upgrades
- Ensure `versionCode` increases strictly across builds cleanly via CI counters, target Google Play's currently required `targetSdk`, and test upgrade migrations from the prior production `versionCode`.
- Promote releases through `internal` -> `closed testing` -> `production` staged rollout (e.g., `5% -> 20% -> 50% -> 100%`) watching ANR and crash-free session alerts between steps.

## Verify
Install and smoke-test a release-signed minified `.aab` on a physical device via `bundletool` checking serialization, ProGuard stripping, and upgrade migration cleanly.
