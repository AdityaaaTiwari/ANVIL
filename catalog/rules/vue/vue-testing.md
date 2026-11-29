---
description: Vue testing conventions
profile: standard
globs: **/*.test.ts, **/*.spec.ts, tests/**/*.spec.ts, tests/**/*.test.ts
---

# Vue Testing

- Mount components with `@vue/test-utils` testing emitted events, slots, and visible DOM output via roles/labels rather than internal instance state.
- Provide fresh Pinia instances (`createTestingPinia` or isolated `setActivePinia(createPinia())`) per test so store state never leaks.
- Flush async DOM updates explicitly (`await nextTick()` / `flushPromises()`) and mock API boundaries cleanly instead of sleeping or making network requests.
- Verify prop contracts, loading/error states, and keyboard interactions for interactive components.
