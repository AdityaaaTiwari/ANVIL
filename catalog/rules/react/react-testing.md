---
description: React testing conventions
profile: standard
globs: **/*.test.tsx, **/*.spec.tsx, **/*.test.jsx, **/*.spec.jsx
---

# React Testing

- Query components with React Testing Library by accessible role and label (`getByRole`, `getByLabelText`) instead of CSS classes or `testId` fallbacks.
- Simulate real user interactions via `@testing-library/user-event` and assert rendered behavior, not internal component state or hook internals.
- Stub network responses at the fetch/MSW boundary rather than mocking child components wholesale unless isolating heavy third-party widgets.
- Avoid fixed `setTimeout` waits; await `findBy*` queries cleanly and use fake timers only when testing debounce/interval behavior.
