---
description: Java testing conventions
profile: standard
globs: **/*Test.java, **/*Tests.java, **/*IT.java, src/test/**/*.java
---

# Java Testing

- Use JUnit 5 with `@ParameterizedTest` instead of copy-pasted test methods.
- Inject clocks (`java.time.Clock`) and fake HTTP/repository clients rather than hitting live networks or wall clocks.
- Use AssertJ or JUnit `assertAll` for clear failure diagnostics, and `@TempDir` for filesystem cleanup.
- Isolate slow database or integration suites with `*IT.java` or tags so fast unit checks finish quickly.
