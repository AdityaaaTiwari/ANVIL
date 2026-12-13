import { createHmac, generateKeyPairSync, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import install from "../../api/github/install.js";
import setup from "../../api/github/setup.js";
import webhook from "../../api/github/webhook.js";
import type { VercelRequest, VercelResponse } from "../../api/_lib/vercel-types.js";
import { temporaryDirectory, removeDirectory } from "./support.js";

function response() {
  return {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
    redirect: vi.fn(),
  } satisfies VercelResponse;
}

it("installs, verifies a pull request and opens a setup PR only on signed commands", async () => {
  const home = await temporaryDirectory("github-home");
  const secret = randomBytes(32).toString("hex");
  const head = "a".repeat(40);
  const repo = "/repos/team/demo";
  const pullUrl = "https://github.com/team/demo/pull/8";
  const routes = new Map<string, unknown>([
    ["POST /app/installations/42/access_tokens", { token: randomBytes(24).toString("hex") }],
    ["GET " + repo + "/pulls/7/files", [{ filename: "README.md", status: "modified", additions: 1, deletions: 0 }]],
    ["GET " + repo + "/git/trees/" + head, { tree: [], truncated: false }],
    ["GET " + repo + "/issues/7/comments", []],
    ["POST " + repo + "/issues/7/comments", { html_url: "https://github.com/team/demo/pull/7#issuecomment-1" }],
    ["POST " + repo + "/check-runs", { html_url: "https://github.com/team/demo/runs/1" }],
    ["GET " + repo, { default_branch: "main" }],
    ["GET " + repo + "/git/trees/main", { tree: [], truncated: false }],
    ["GET " + repo + "/commits", []],
    ["GET " + repo + "/git/ref/heads/main", { object: { sha: "base" } }],
    ["GET " + repo + "/git/commits/base", { tree: { sha: "root" } }],
    ["POST " + repo + "/git/trees", { sha: "tree" }],
    ["POST " + repo + "/git/commits", { sha: "commit" }],
    ["POST " + repo + "/git/refs", {}],
    ["POST " + repo + "/pulls", { html_url: pullUrl, number: 8 }],
  ]);
  const writes: Array<{ path: string; body: unknown }> = [];
  const unexpected: string[] = [];
  const server = createServer(async (req, res) => {
    const path = new URL(req.url!, "http://localhost").pathname;
    const key = req.method + " " + path;
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.method === "POST") writes.push({ path, body: JSON.parse(body || "{}") });
    if (!routes.has(key)) {
      if (key !== "GET " + repo + "/contents/.anvil/lead-receipt.json") unexpected.push(key);
      res.statusCode = 404;
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(routes.get(key) ?? { message: "Missing" }));
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing HTTP port");
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    for (const [name, value] of Object.entries({
      HOME: home,
      USERPROFILE: home,
      GITHUB_APP_SLUG: "anvil-workbench",
      GITHUB_APP_ID: "12",
      GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      GITHUB_WEBHOOK_SECRET: secret,
      GITHUB_CLIENT_ID: "test",
      GITHUB_CLIENT_SECRET: randomBytes(16).toString("hex"),
      KV_REST_API_URL: "https://kv.invalid",
      KV_REST_API_TOKEN: "local",
    }))
      vi.stubEnv(name, value);
    const localFetch = globalThis.fetch;
    const commands: string[][] = [];
    vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
      const url = new URL(input);
      if (url.origin === "https://kv.invalid") {
        commands.push(JSON.parse(String(init.body)));
        return Response.json({ result: null });
      }
      if (url.origin !== "https://api.github.com") throw new Error("Unexpected origin");
      return localFetch("http://127.0.0.1:" + address.port + url.pathname + url.search, { ...init, redirect: "error" });
    });
    const redirect = response();
    install({ method: "GET", headers: {}, async *[Symbol.asyncIterator]() {} }, redirect);
    expect(redirect.redirect).toHaveBeenCalledWith(302, "https://github.com/apps/anvil-workbench/installations/new");
    const login = response();
    await setup(
      {
        method: "GET",
        headers: { accept: "text/html" },
        query: { installation_id: "42" },
        async *[Symbol.asyncIterator]() {},
      },
      login
    );
    expect(login.redirect).toHaveBeenCalledWith(302, "/api/github/login?installation_id=42");

    async function deliver(event: string, payload: object, key = secret) {
      const raw = Buffer.from(
        JSON.stringify({
          installation: { id: 42, app_id: 12 },
          repository: { full_name: "team/demo", owner: { login: "team" }, name: "demo" },
          ...payload,
        })
      );
      const signature = createHmac("sha256", key).update(raw).digest("hex");
      const req: VercelRequest = {
        method: "POST",
        headers: { "x-github-event": event, "x-hub-signature-256": "sha256=" + signature },
        async *[Symbol.asyncIterator]() {
          yield raw;
        },
      };
      const res = response();
      await webhook(req, res);
      return { status: res.status.mock.calls[0]?.[0], body: res.json.mock.calls[0]?.[0] };
    }
    const pull = { action: "opened", pull_request: { number: 7, head: { sha: head } } };
    expect((await deliver("pull_request", pull, "wrong")).status).toBe(401);
    expect(writes).toHaveLength(0);
    expect(commands).toHaveLength(0);
    expect(
      await deliver("installation", {
        action: "created",
        installation: { id: 42, app_id: 12, account: { login: "team", type: "Organization", id: 5 } },
      })
    ).toMatchObject({ status: 200, body: { stored: true } });
    expect(await deliver("pull_request", pull)).toMatchObject({ status: 200, body: { action: "check-run" } });
    const posts = (suffix: string) => writes.filter((w) => w.path === repo + suffix).map((w) => w.body);
    expect(posts("/issues/7/comments")).toEqual([
      {
        body: expect.stringMatching(
          /ANVIL Pull Request Verification[\s\S]*Shield Score[\s\S]*Change Risk[\s\S]*sha256:[a-f0-9]{16}/
        ),
      },
    ]);
    expect(posts("/check-runs")).toMatchObject([
      {
        name: "ANVIL",
        head_sha: head,
        status: "completed",
        conclusion: "success",
        output: { summary: expect.stringMatching(/risk[\s\S]*shield/i) },
      },
    ]);
    expect(
      await deliver("issue_comment", {
        action: "created",
        issue: { number: 7, pull_request: {} },
        comment: { body: "/anvil analyze", author_association: "OWNER", user: { type: "User", login: "dev" } },
      })
    ).toMatchObject({ status: 200, body: { action: "analyze", url: pullUrl } });
    expect(posts("/pulls")).toMatchObject([{ base: "main", head: "anvil/setup" }]);
    expect(posts("/issues/7/comments")[1]).toEqual({ body: expect.stringContaining("Opened " + pullUrl) });
    expect(commands).toContainEqual(["LPUSH", "anvil:repo:team/demo:events", expect.stringContaining("check-run")]);
    expect(unexpected).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    server.close();
    server.closeAllConnections();
    await removeDirectory(home);
  }
});
