---
description: Author idempotent Ansible playbooks and roles with Vault secrets, check-mode safety, and lint verification
profile: standard
languages: ansible
tags: ansible, automation, infrastructure, devops
---

# Ansible playbooks

Use when writing or modifying Ansible playbooks, inventories, roles, or host variables.

## Idempotency and modules
- Prefer native idempotent modules (`ansible.builtin.apt`, `template`, `lineinfile`, `service`) over `shell` or `command`.
- When `command`/`shell` is unavoidable, set `creates`, `removes`, `changed_when`, and `failed_when` explicitly so `--check` mode and re-runs stay accurate.
- Quote template expressions cleanly and guard destructive handlers with explicit `notify` triggers.

## Security and structure
- Encrypt private keys, API tokens, and passwords in Ansible Vault (`ansible-vault`) and set `no_log: true` on tasks handling sensitive parameters.
- Separate environment inventories cleanly (`group_vars/`, `host_vars/`) and pin collection versions in `requirements.yml`.

## Verify
Run `ansible-lint`, `ansible-playbook --syntax-check`, and `ansible-playbook --check --diff` before running against target hosts.
