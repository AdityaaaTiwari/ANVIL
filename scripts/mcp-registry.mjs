import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

function outcome(result) {
  return {
    ok: result.status === 0,
    output: [result.stdout, result.stderr, result.error?.message].filter(Boolean).join("\n").trim(),
  };
}

export async function waitForNpm(version, wait = sleep, now = Date.now) {
  const deadline = now() + 30 * 60_000;
  const name = "anvil-engineering-workbench@" + version;
  while (now() < deadline) {
    const options = { encoding: "utf8", timeout: Math.max(1, Math.min(20_000, deadline - now())) };
    const view = spawnSync("npm", ["view", name, "version", "--prefer-online", "--fetch-retries=0"], options);
    const result = outcome(view);
    if (result.ok && result.output.split(/\r?\n/)[0] === version) return;
    await wait(Math.max(0, Math.min(20_000, deadline - now())));
  }
  throw new Error(
    "npm did not serve " +
      version +
      " within 30 minutes. Run Publish to MCP Registry (mcp-registry.yml) manually for v" +
      version +
      " when npm serves it."
  );
}

// Publisher diagnostics can wrap a JSON error body in human-readable text.
function delay(output) {
  if (!/["']?retryable["']?\s*:\s*true\b/i.test(output)) return;
  const seconds =
    /\bretry[-_ ]?after(?:[-_ ]?seconds)?["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)/i.exec(output) ??
    /\bretry (?:in|after) (\d+(?:\.\d+)?)\s*s/i.exec(output);
  return Math.max(10, Number(seconds?.[1] ?? 0)) * 1000;
}

export async function publish(wait = sleep) {
  for (let retry = 0; retry <= 5; retry++) {
    const result = outcome(spawnSync("./mcp-publisher", ["publish"], { encoding: "utf8" }));
    if (result.ok) {
      console.log(result.output);
      return;
    }
    const ms = delay(result.output);
    if (ms === undefined || retry === 5) throw new Error(result.output || "MCP Registry publish failed");
    console.warn("MCP Registry requested a retry. Waiting " + ms / 1000 + " seconds (" + (retry + 1) + "/5).");
    await wait(ms);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "wait") {
    const { version } = JSON.parse(readFileSync("server.json", "utf8"));
    await waitForNpm(version);
  } else if (process.argv[2] === "publish") await publish();
  else throw new Error("Specify wait or publish.");
}
