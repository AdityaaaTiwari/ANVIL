import me from "../api/github/me.js";
import { installationRecord } from "../api/_lib/github-app.js";
import { afterEach, expect, it, vi } from "vitest";
import install from "../api/github/install.js";
import setup from "../api/github/setup.js";
import type { VercelRequest, VercelResponse } from "../api/_lib/vercel-types.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

for (const handler of [install, setup]) {
  const route = handler === install ? "install" : "setup";
  async function incomplete(accept: string) {
    vi.stubEnv("GITHUB_APP_SLUG", undefined);
    const req = {
      method: "GET",
      headers: { accept },
      query: { installation_id: "42" },
      async *[Symbol.asyncIterator]() {},
    } satisfies VercelRequest;
    const res = {
      setHeader: vi.fn(),
      status: vi.fn().mockReturnThis(),
      send: vi.fn(),
      json: vi.fn(),
      redirect: vi.fn(),
    } satisfies VercelResponse;
    await handler(req, res);
    expect(res.status).toHaveBeenCalledWith(503);
    return res;
  }

  it(route + " explains incomplete setup to browsers", async () => {
    const res = await incomplete("text/html,application/xhtml+xml,*/*;q=0.8");
    expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "text/html; charset=utf-8");
    expect(res.send).toHaveBeenCalledWith(expect.stringContaining("GitHub App setup is incomplete"));
    expect(res.json).not.toHaveBeenCalled();
  });

  it(route + " keeps JSON errors for API clients", async () => {
    for (const accept of ["application/json", "*/*", "text/html;q=0,application/json"]) {
      const res = await incomplete(accept);
      expect(res.json).toHaveBeenCalledWith({ error: expect.any(String) });
      expect(res.send).not.toHaveBeenCalled();
    }
  });
}

it("returns only repositories from active installations to the Control Center", async () => {
  vi.stubEnv("GITHUB_APP_ID", "12");
  vi.stubEnv("KV_REST_API_URL", "https://kv.invalid");
  vi.stubEnv("KV_REST_API_TOKEN", "local");
  const visible = { fullName: "team/demo", installationId: 42, private: true };
  const session = {
    userId: 1,
    login: "dev",
    installationIds: [42, 43],
    repositories: [visible, { ...visible, fullName: "team/removed", installationId: 43 }],
  };
  const values = [session, installationRecord({ id: 42, app_id: 12, account: { login: "team" } }), null];
  vi.stubGlobal("fetch", async () => {
    const value = values.shift();
    return Response.json({ result: value ? JSON.stringify(value) : null });
  });
  const req = {
    method: "GET",
    headers: { cookie: "anvil_github_session=" + "x".repeat(43) },
    async *[Symbol.asyncIterator]() {},
  };
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn(), redirect: vi.fn() };
  await me(req, res);
  expect(res.status).toHaveBeenCalledWith(200);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ repositories: [visible], reauthRequired: false }));
});
