import { describe, expect, it } from "vitest";
import { isChangedLine, parseChangedLines } from "../src/core/changed-lines.js";

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -3 +3 @@ export function a() {
-  return 1;
+  return 2;
@@ -10,2 +10,0 @@ export function b() {
-  old();
-  older();
@@ -20,0 +19,3 @@ export function c() {
+  one();
+  two();
+  three();
diff --git a/src/gone.ts b/src/gone.ts
deleted file mode 100644
--- a/src/gone.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-x
-y
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+export const n = 1;
+export const m = 2;
`;

describe("changed lines", () => {
  it("reads the new-side ranges of a zero-context diff", () => {
    const changed = parseChangedLines(DIFF);
    expect(changed.get("src/a.ts")).toEqual([
      [3, 3],
      [19, 21],
    ]);
    expect(changed.has("src/gone.ts")).toBe(false);
    expect(changed.get("src/new.ts")).toEqual([[1, 2]]);
  });

  it("answers whether a finding's line was added or modified by the change", () => {
    const changed = parseChangedLines(DIFF);
    changed.set("notes/untracked.ts", "all");
    expect(isChangedLine(changed, "src/a.ts", 3)).toBe(true);
    expect(isChangedLine(changed, "src/a.ts", 4)).toBe(false);
    // A pure deletion adds no lines, so the lines around it are not "changed".
    expect(isChangedLine(changed, "src/a.ts", 10)).toBe(false);
    expect(isChangedLine(changed, "src/a.ts", 21)).toBe(true);
    expect(isChangedLine(changed, "src\\new.ts", 2)).toBe(true);
    expect(isChangedLine(changed, "notes/untracked.ts", 999)).toBe(true);
    expect(isChangedLine(changed, "src/other.ts", 1)).toBe(false);
  });
});
