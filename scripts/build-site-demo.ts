import { writeFile } from "node:fs/promises";
import path from "node:path";
import { buildSiteGateDemo } from "../src/core/site-demo.js";

const out = path.resolve("public", "assets", "gate-demo.json");
const demo = await buildSiteGateDemo();
await writeFile(out, JSON.stringify(demo, null, 2) + "\n", "utf8");
process.stdout.write(`Wrote ${demo.cases.length} cases to ${path.relative(process.cwd(), out)}\n`);
