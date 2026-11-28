---
description: Python security conventions
profile: standard
globs: **/*.py
---

# Python Security

- Never call `pickle.loads`, `yaml.load` (use `yaml.safe_load`), `eval`, or `exec` on untrusted data.
- Invoke OS commands with `subprocess.run([...], shell=False)` using argument lists rather than interpolated shell strings.
- Use parameterized SQL (`cursor.execute("... WHERE id = %s", (id,))`) or ORM bindings; never build queries with f-strings.
- Use `secrets` for tokens and `hmac.compare_digest` for MAC comparison; validate outbound URLs against SSRF and resolve paths within allowed roots.
