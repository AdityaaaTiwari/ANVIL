---
description: Inspect concurrent code for race conditions, deadlocks and cancellation leaks
argument-hint: <file or module path>
profile: standard
---

# /concurrency-review
Act as the ANVIL **concurrency-reviewer** agent on `$ARGUMENTS`. Check lock ordering, shared mutable state, async cancellation propagation, resource leaks and race-free synchronization under load.
