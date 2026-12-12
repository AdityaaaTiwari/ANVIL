import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, expect, inject, it } from "vitest";
import {
  addSyntheticSecret,
  createFixture,
  isolatedEnvironment,
  removeDirectory,
  temporaryDirectory,
} from "./support.js";

let browser: Browser;
let processHandle: ChildProcess | undefined;
let scratch: string | undefined;
let root: string;
let url: string;
let page: Page | undefined;

beforeAll(async () => {
  browser = await chromium.launch(
    process.env.ANVIL_E2E_CHROMIUM ? { executablePath: process.env.ANVIL_E2E_CHROMIUM } : {}
  );
});

afterAll(async () => {
  await browser?.close();
});

beforeEach(async () => {
  scratch = await temporaryDirectory("e2e-dashboard");
  const env = await isolatedEnvironment(path.join(scratch, "home"));
  ({ root } = await createFixture(scratch, env));
  // anvil-disable-next-line ANVIL-R002 -- launches the installed Node CLI with fixed argv and no shell
  const child = spawn(process.execPath, [inject("installedAnvil"), "dashboard", root, "--port", "0"], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
    windowsHide: true,
  });
  processHandle = child;
  url = await new Promise<string>((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const deadline = setTimeout(() => reject(new Error(`Dashboard did not start: ${stderr || stdout}`)), 30_000);
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
      const match = /^ANVIL dashboard: (http:\/\/127\.0\.0\.1:\d+)$/m.exec(stdout);
      if (match) {
        clearTimeout(deadline);
        resolve(match[1]!);
      }
    });
    child.once("error", (error) => {
      clearTimeout(deadline);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(deadline);
      reject(new Error(`Dashboard exited ${code}: ${stderr || stdout}`));
    });
  });
  page = await browser.newPage({ reducedMotion: "reduce" });
});

afterEach(async () => {
  try {
    await page?.close();
    if (processHandle?.pid && processHandle.exitCode === null && processHandle.signalCode === null) {
      const closed = once(processHandle, "close");
      processHandle.kill();
      await closed;
    }
  } finally {
    if (scratch) await removeDirectory(scratch);
    page = undefined;
    processHandle = undefined;
    scratch = undefined;
  }
});

it("shows a clean policy gate, then shows the security finding after reevaluation", async () => {
  await page!.goto(url);
  await page!.getByRole("button", { name: /Policy & Gate/ }).click();
  const status = page!.locator("#gateStatusMetric");
  await expect.poll(() => status.textContent()).toBe("PASSED");
  await addSyntheticSecret(root);
  await page!.getByRole("button", { name: /Re-Evaluate Gate/i }).click();
  await expect.poll(() => status.textContent()).toBe("FAILED");
  const findings = page!.locator("#gateFindingsList");
  await expect.poll(() => findings.textContent()).toMatch(/Exposed GitHub Personal Access Token/);
  expect(await findings.textContent()).toContain("credentials.mjs");
  expect(await findings.textContent()).toContain("github-pat");
});

it("replaces the evaluating status and findings spinner when the gate API fails", async () => {
  await page!.route("**/api/gate", (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }));
  await page!.goto(url);
  await page!.getByRole("button", { name: /Policy & Gate/ }).click();
  await expect.poll(() => page!.locator("#gateFindingsList .error").textContent()).toContain("Request failed (503)");
  expect(await page!.locator("#gateFindingsList .loading").count()).toBe(0);
  expect(await page!.locator("#gateStatusMetric").textContent()).toBe("ERROR");
});
