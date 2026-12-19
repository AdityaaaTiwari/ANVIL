import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { repoRoot } from "./support.js";

const publicDir = path.join(repoRoot, "public");
const types: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

let server: Server | undefined;
let browser: Browser | undefined;
let context: BrowserContext;
let page: Page;
let origin: string;
let errors: string[];

beforeAll(async () => {
  server = createServer(async (request, response) => {
    try {
      const route = new URL(request.url ?? "/", "http://localhost").pathname;
      const file = path.resolve(publicDir, "." + decodeURIComponent(route === "/" ? "/index.html" : route));
      const relative = path.relative(publicDir, file);
      if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative))
        throw new Error("Path outside public directory");
      const contents = await readFile(file);
      response.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
      response.end(contents);
    } catch {
      response.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Site fixture has no bound TCP port");
  origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch(
    process.env.ANVIL_E2E_CHROMIUM ? { executablePath: process.env.ANVIL_E2E_CHROMIUM } : {}
  );
});

beforeEach(async () => {
  context = await browser!.newContext({ reducedMotion: "reduce" });
  // The browser still loads all first-party HTML, scripts, images and demo data over HTTP.
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.fulfill({ status: 200, contentType: "text/css", body: "" })
  );
  page = await context.newPage();
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
});

afterEach(async () => {
  await context?.close();
  expect(errors).toEqual([]);
});

afterAll(async () => {
  try {
    await browser?.close();
  } finally {
    if (server)
      await new Promise<void>((resolve, reject) => server!.close((error) => (error ? reject(error) : resolve())));
  }
});

it("shows the current package version and confirms a real clipboard write", async () => {
  const { version } = JSON.parse(await readFile(path.join(repoRoot, "package.json"), "utf8"));
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await page.goto(origin);
  const command = page.locator("#hero #heroCmd");
  const expected = `npx -y anvil-engineering-workbench@${version} check`;
  expect(await command.textContent()).toBe(expected);
  const copy = page.locator('[data-copy="#heroCmd"]');
  await copy.click();
  await expect.poll(() => copy.textContent()).toBe("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
});

it("shows keyboard copy instructions when both clipboard mechanisms fail", async () => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("Clipboard permission denied for fixture")) },
    });
    document.execCommand = () => false;
  });
  await page.goto(origin);
  const copy = page.locator('[data-copy="#heroCmd"]');
  await copy.click();
  await expect.poll(() => copy.textContent()).toBe("Press Ctrl+C");
  expect(await copy.evaluate((button) => button.classList.contains("done"))).toBe(false);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(await page.locator("#heroCmd").textContent());
});

it("keeps benchmark tab selection, focus and panel labeling in sync", async () => {
  await page.goto(origin);
  const tabs = page.getByRole("tab");
  const first = tabs.first();
  const panel = page.locator("#casePanel");
  await first.waitFor();
  expect(await tabs.count()).toBeGreaterThan(2);
  await first.focus();

  async function assertSelected(tab: ReturnType<Page["locator"]>) {
    const id = await tab.getAttribute("id");
    expect(await tab.getAttribute("aria-selected")).toBe("true");
    expect(await page.locator('[role="tab"][aria-selected="true"]').count()).toBe(1);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe(id);
    expect(await panel.getAttribute("aria-labelledby")).toBe(id);
  }

  await assertSelected(first);
  await page.keyboard.press("ArrowDown");
  await assertSelected(tabs.nth(1));
  await page.keyboard.press("End");
  await assertSelected(tabs.last());
});

it("opens and closes the mobile navigation with an accessible label and Escape", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin);
  const menu = page.locator("#menuToggle");
  expect(await menu.isVisible()).toBe(true);
  expect(await menu.getAttribute("aria-label")).toBe("Open menu");
  await menu.click();
  expect(await menu.getAttribute("aria-label")).toBe("Close menu");
  expect(await menu.getAttribute("aria-expanded")).toBe("true");
  await page.keyboard.press("Escape");
  expect(await menu.getAttribute("aria-label")).toBe("Open menu");
  expect(await menu.getAttribute("aria-expanded")).toBe("false");
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("menuToggle");
});

it("guides first-time Control Center users and offers recovery for an incomplete session", async () => {
  const user = { login: "dev" };
  let session: object = { user, installations: [], repositories: [] };
  await page.route("**/api/github/me", (route) => route.fulfill({ json: session }));
  await page.goto(origin + "/app/index.html");
  const steps = page.locator("ol.steps");
  await steps.waitFor({ timeout: 5000 });
  expect(await steps.getByRole("listitem").count()).toBe(3);
  const install = steps.getByRole("link", { name: "Install the app" });
  expect(await install.getAttribute("href")).toBe("/api/github/install");
  await install.focus();
  await page.keyboard.press("Tab");
  expect(await page.locator(":focus").textContent()).toBe("Choose repositories");
  expect(await steps.textContent()).toContain("/anvil analyze");

  session = { user, installations: [{ id: 42 }], repositories: [] };
  await page.reload();
  await page.getByRole("heading", { name: "Waiting for your first pull request" }).waitFor({ timeout: 5000 });
  expect(await page.locator(".first-pr").textContent()).toContain("/anvil analyze");

  session = {};
  await page.reload();
  await page.getByRole("alert").waitFor({ timeout: 5000 });
  expect(await page.getByRole("alert").textContent()).toContain("incomplete session");
  session = { user, installations: [], repositories: [] };
  await page.getByRole("button", { name: "Try again" }).click();
  await steps.waitFor({ timeout: 5000 });
});
