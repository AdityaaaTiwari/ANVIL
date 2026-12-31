---
description: Strengthen tests for observable behavior missed by mutation testing and verify the new tests with ANVIL
profile: standard
tags: testing, quality, mutation
---

# Close test gaps

Use when a change needs stronger tests. `anvil mutate` runs the project's tests and any setup command in a temporary copy. Review those commands first and use a trusted project. Keep credentials out of commands because ANVIL saves them locally.

1. Find the test command that exercises the change. Run `anvil mutate --json --test "<test command>"` with the requested base and any required `--setup`. Record the initial count and each missed bug. If the run gives no answer, explain why. Check unloaded files before claiming coverage.
2. For each missed bug, identify an input and an observable difference in the result, error or side effect. Group related cases. If no user could observe a difference, record the file, line, kind and reason for leaving it out. Keep uncertain cases separate.
3. Add tests only. Exercise the public behavior with meaningful inputs, including nearby boundary cases. Never inspect source text or assert how a line is written. Do not edit production code or weaken, skip or delete any test.
4. Run the tests on the real code. They must pass. If the real code looks wrong, stop and tell the user what happened, what you expected and which input showed it. Never change the expectation just to get a pass.
5. Run `anvil mutate --missed` in the same folder. It reuses the saved test and setup commands. Repeat the test-writing and verification cycle at most three times total. Stop earlier if all are caught, only explained exclusions remain, or verification gives no answer. A missing line or an inconclusive run does not count as caught.
6. Finish with `anvil check`. Report how many bugs were tried and missed initially, how many the new tests catch now, all remaining gaps and every exclusion with its reason. Include the test and check results.
