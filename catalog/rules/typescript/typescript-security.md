---
description: TypeScript and JavaScript security conventions
profile: standard
globs: **/*.ts, **/*.tsx, **/*.js, **/*.jsx, **/*.mjs, **/*.cjs
---

# TypeScript Security

- Never use `eval`, `new Function`, `child_process` with `shell: true` on user input, or `dangerouslySetInnerHTML` with unsanitized strings.
- Guard dynamic object lookups against prototype pollution (`Object.hasOwn`, `Map`, or schema-validated keys instead of `obj[userKey] = val`).
- Validate URLs (scheme allow-list + private/metadata IP blocking) before server-side `fetch` calls to prevent SSRF.
- Canonicalize file paths with `path.resolve` + realpath checks inside base directories before disk reads/writes, and never commit hardcoded tokens.
