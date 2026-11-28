---
description: Java security conventions
profile: standard
globs: **/*.java
---

# Java Security

- Never deserialize untrusted byte streams with `ObjectInputStream`; prefer schema-validated JSON and disable DTDs/external entities (`XXE`) on XML parsers.
- Use `PreparedStatement` or bound JPA query parameters exclusively; never concatenate user input into SQL, JPQL, or `ProcessBuilder` shell strings.
- Use `SecureRandom` and `MessageDigest.isEqual` for cryptographic tokens and MAC checks, never `java.util.Random` or `Arrays.equals`.
- Canonicalize file paths (`Path.normalize().toRealPath()`) inside allowed roots and avoid logging Authorization headers or credentials.
