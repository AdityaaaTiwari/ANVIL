import { writeFile } from "node:fs/promises";
import { harnessCompatibilityMarkdown } from "../src/core/harness-capabilities.js";

await writeFile(new URL("../docs/compatibility.md", import.meta.url), harnessCompatibilityMarkdown(), "utf8");
console.log("Wrote docs/compatibility.md");
