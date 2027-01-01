---
description: Add behavior tests for missed bugs and verify them with ANVIL
argument-hint: [path and test command]
profile: standard
---

# /close-gaps

Apply the **close-test-gaps** skill to `$ARGUMENTS`. Run `anvil mutate --json` with the project test command. Add behavior tests only and verify them on the real code. Stop and report any apparent production bug. Run `anvil mutate --missed` for up to three rounds, then `anvil check`. Report the initial misses, bugs caught now and any omissions with reasons.
