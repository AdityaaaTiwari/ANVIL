---
description: Automate reliable iOS App Store releases covering code signing, PrivacyInfo manifests, TestFlight beta, and phased rollouts
profile: standard
languages: swift
tags: mobile, ios, swift, release
---

# iOS app release

Use when configuring Fastlane/Xcode Cloud CI builds, App Store Connect uploads, privacy manifests, or App Store rollouts.

## Signing and privacy compliance
- Manage signing certificates and provisioning profiles cleanly via Fastlane `match` or App Store Connect API keys in CI (`readonly: true` on CI runners), never checking private `.p12` certificates or Passwords into Git.
- Maintain an accurate `PrivacyInfo.xcprivacy` manifest covering required-reason APIs (UserDefaults, file timestamps, disk space) and SDK third-party privacy bundles before TestFlight submission.
- Strip debug symbols cleanly for release while archiving `.dSYM` bundles for symbolicated crash reporting.

## Release and verification
- Automate incrementing build numbers (`CFBundleVersion`) monotonically per CI tag/upload while deriving marketing `CFBundleShortVersionString` from release tags.
- Ship to internal/external TestFlight testers first, verify deep links/in-app purchases against StoreKit Sandbox, and enable **Phased Release** (`7-day` rollout) in App Store Connect to pause cleanly if crash rates spike.

## Verify
Run `xcodebuild test`, archive & validate IPA export with zero missing entitlements or privacy API warnings before TestFlight upload.
