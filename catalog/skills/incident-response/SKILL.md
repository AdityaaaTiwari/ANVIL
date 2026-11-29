---
description: Run calm, effective production incident response with fast mitigation, clear roles, status updates, and blameless follow-ups
profile: standard
tags: operations, reliability, incident-response
---

# Incident response

Use when triaging live production outages, drafting incident runbooks, or leading post-incident reviews.

## Triage and mitigation
- Assign clear roles immediately: Incident Commander (coordination & comms) and Operations Lead (hands-on debugging & rollback), preventing duplicate edits.
- Prioritize restoring service over root-cause perfection: roll back recent deploys, toggle feature-flag kill switches, fail over traffic, or rate-limit abusive load first.
- Capture key timestamps, metrics screenshots, and command logs in one dedicated incident channel during mitigation.

## Communication and postmortem
- Publish crisp status updates on a fixed cadence stating known customer impact, current mitigation action, and next update time—never speculate prematurely.
- Write blameless postmortems within 48 hours focused on system/process gaps (`contributing factors`, `what worked`, `time to detect/mitigate`, bounded corrective action items with owners and due dates).

## Verify
Verify runbooks against staging fault drills (rollback, flag toggle, DB failover) so commands work without guesswork during an outage.
