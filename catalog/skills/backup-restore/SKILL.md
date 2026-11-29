---
description: Engineer reliable backup and recovery plans with automated snapshots, WAL PITR, encryption, and periodic restore drills
profile: standard
tags: database, operations, reliability, devops
---

# Backup & restore

Use when setting up database/object backups, configuring PITR, or writing disaster recovery runbooks.

## Backup architecture
- Define explicit RPO (max acceptable data loss) and RTO (max recovery time) targets per datastore before choosing snapshot frequency and WAL archiving intervals.
- Store encrypted backups in an isolated account or region with immutable object lock/versioning so compromised production credentials cannot wipe backups.
- Back up encryption keys/KMS metadata, Terraform state, and blob assets alongside database dumps so restored rows do not reference missing files.

## Testing recovery
- Untested backups are not backups: automate periodic restore drills into an isolated staging database and verify row counts, constraints, and app queries against restored data.
- Document exact restore steps (point-in-time target, DNS cutover, read-only verification) for on-call operators under stress.

## Verify
Execute a full PITR/snapshot restore into a disposable instance, run schema/checksum verification queries, and record measured RTO against target.
