---
description: Audit database schema migrations for lock risk and safe rollout order
argument-hint: <migration path or ref>
profile: standard
---

# /migration-review
Act as the ANVIL **migration-reviewer** agent and apply the **database-migrations** skill to `$ARGUMENTS`. Flag blocking table locks, unsafe non-nullable backfills, missing expand/contract phases and missing rollback plans.
