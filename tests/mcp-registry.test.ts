import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { publish, waitForNpm } from "../scripts/mcp-registry.mjs";

vi.mock("node:child_process", () => ({ spawnSync: vi.fn() }));
const fake = vi.mocked(spawnSync);
function response(status: number, stdout = "", stderr = "") {
  return { status, stdout, stderr, pid: 1, output: [], signal: null } as ReturnType<typeof spawnSync>;
}
let elapsed = 0;
const wait = async (ms: number) => {
  elapsed += ms;
};
beforeEach(() => {
  elapsed = 0;
  fake.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("waits through eleven minutes of npm propagation and requires the exact version", async () => {
  fake.mockImplementation(() => (elapsed >= 660000 ? response(0, "3.4.1\n") : response(0, "3.4.0")));
  await waitForNpm("3.4.1", undefined, wait, () => elapsed);
  expect(elapsed).toBe(660000);
  expect(fake).toHaveBeenCalledWith(
    "npm",
    expect.arrayContaining(["view", "anvil-engineering-workbench@3.4.1", "version"]),
    expect.objectContaining({ timeout: 20000 })
  );
});

it("includes npm runtime in the deadline and names manual recovery", async () => {
  fake.mockImplementation(() => {
    elapsed += 10000;
    return response(1);
  });
  await expect(waitForNpm("3.4.1", undefined, wait, () => elapsed)).rejects.toThrow(
    /30 minutes.*mcp-registry\.yml.*v3\.4\.1/
  );
  expect(elapsed).toBe(1800000);
  expect(fake.mock.calls.every(([command]) => command === "npm")).toBe(true);
});

it("honors publisher errors on stderr and stdout, with a ten second floor", async () => {
  fake
    .mockReturnValueOnce(
      response(1, "", '400 {"code":"package_version_not_found","retryable":true,"retry_after_seconds":34}')
    )
    .mockReturnValueOnce(response(1, '{"retryable":true,"retryAfter":1}'))
    .mockReturnValueOnce(response(1, 'Retry-After: 15\n{"retryable":true}'))
    .mockReturnValueOnce(response(0, "ok"));
  await publish(undefined, wait);
  expect(elapsed).toBe(59000);
  expect(fake).toHaveBeenCalledTimes(4);
  expect(fake).toHaveBeenCalledWith("./mcp-publisher", ["publish"], expect.any(Object));
});

it.each([
  ["retryable: true", 6],
  ['{"retryable":false}', 1],
  ["invalid package", 1],
] as const)("stops on %s after %i attempts", async (message, count) => {
  fake.mockReturnValue(response(1, "", message));
  await expect(publish(undefined, wait)).rejects.toThrow(message);
  expect(fake).toHaveBeenCalledTimes(count);
  expect(elapsed).toBe((count - 1) * 10000);
});

it.each(["release", "mcp-registry"])("gates %s registry access on npm", (name) => {
  const source = readFileSync(".github/workflows/" + name + ".yml", "utf8");
  expect(source).toMatch(
    /set -euo pipefail[\s\S]+mcp-registry\.mjs wait[\s\S]+mcp-publisher login github-oidc[\s\S]+mcp-registry\.mjs publish/
  );
  if (name === "release") expect(source).toMatch(/Publish server\.json to MCP Registry[\s\S]*continue-on-error: true/);
});
