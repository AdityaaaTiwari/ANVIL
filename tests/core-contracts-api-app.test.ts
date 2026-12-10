import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "../api/_lib/vercel-types.js";

const state = vi.hoisted(() => ({
  session: {
    login: "octo",
    userId: 1,
    installationIds: [7],
    repositories: [{ installationId: 7, fullName: "octo/repo" }],
  },
  badge: { fullName: "octo/repo", isPrivate: false, shieldScore: 90, shieldGrade: "A" } as
    Record<string, unknown> | undefined,
  installation: { id: 7 } as { id: number } | null,
  repositoryPrivate: false,
  remoteShield: vi.fn(async () => ({ score: 88, grade: "B" })),
  runDashboardAction: vi.fn(async () => ({
    created: 1,
    updated: 0,
    upToDate: false,
    url: "https://example.test/pull/1",
  })),
  buildRepoOverview: vi.fn(async () => ({
    repository: { fullName: "octo/repo", private: false },
    shield: { score: 90, grade: "A" },
  })),
  recordRepoEvent: vi.fn(async () => undefined),
  saveRepoBadge: vi.fn(async () => undefined),
}));
vi.mock("../api/_lib/github-auth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/_lib/github-auth.js")>();
  return {
    ...actual,
    readSession: async () => state.session,
    getVerifiedInstallations: async (ids: number[]) =>
      ids.map((installationId) => ({
        installationId,
        account: { login: "octo", type: "User" },
        repositorySelection: "all",
      })),
  };
});
vi.mock("../api/_lib/github-app.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/_lib/github-app.js")>();
  return {
    ...actual,
    readRepoBadge: async () => state.badge,
    redisCommand: async () => [],
    recordRepoEvent: state.recordRepoEvent,
    saveRepoBadge: state.saveRepoBadge,
  };
});
vi.mock("../src/github/github-client.js", () => ({
  GitHubClient: {
    forInstallation: vi.fn(async () => ({
      getRepository: async () => ({ private: state.repositoryPrivate, default_branch: "main" }),
    })),
    getRepoInstallation: vi.fn(async () => state.installation),
  },
}));
vi.mock("../src/github/app-handlers.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/github/app-handlers.js")>()),
  remoteShield: state.remoteShield,
}));
vi.mock("../src/github/dashboard-service.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/github/dashboard-service.js")>();
  return { ...actual, buildRepoOverview: state.buildRepoOverview, runDashboardAction: state.runDashboardAction };
});
const { default: handler } = await import("../api/app.js");

function request(
  body = "",
  options: { method?: string; op?: string; name?: string; origin?: string; host?: string; metric?: string } = {}
): VercelRequest {
  const chunks = body === "" ? [] : [Buffer.from(body)];
  return {
    method: options.method ?? "GET",
    headers: { ...(options.origin ? { origin: options.origin } : {}), ...(options.host ? { host: options.host } : {}) },
    query: {
      op: options.op ?? "session",
      ...(options.name ? { name: options.name } : {}),
      ...(options.metric ? { metric: options.metric } : {}),
    },
    async *[Symbol.asyncIterator]() {
      yield* chunks;
    },
  };
}
function response() {
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    headers,
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      return res;
    },
    send(body: string | Buffer) {
      res.body = body;
      return res;
    },
    redirect() {
      return res;
    },
  };
  return res as typeof res & VercelResponse;
}

const saved = { appId: process.env.GITHUB_APP_ID, privateKey: process.env.GITHUB_APP_PRIVATE_KEY };
beforeEach(() => {
  state.session = {
    login: "octo",
    userId: 1,
    installationIds: [7],
    repositories: [{ installationId: 7, fullName: "octo/repo" }],
  };
  state.badge = { fullName: "octo/repo", isPrivate: false, shieldScore: 90, shieldGrade: "A" };
  state.installation = { id: 7 };
  state.repositoryPrivate = false;
  state.remoteShield.mockClear();
  state.runDashboardAction.mockClear();
  state.buildRepoOverview.mockClear();
  state.recordRepoEvent.mockClear();
  state.saveRepoBadge.mockClear();
  process.env.GITHUB_APP_ID = "123";
  process.env.GITHUB_APP_PRIVATE_KEY = "test-key";
});
afterEach(() => {
  if (saved.appId === undefined) delete process.env.GITHUB_APP_ID;
  else process.env.GITHUB_APP_ID = saved.appId;
  if (saved.privateKey === undefined) delete process.env.GITHUB_APP_PRIVATE_KEY;
  else process.env.GITHUB_APP_PRIVATE_KEY = saved.privateKey;
  vi.restoreAllMocks();
});

describe("hosted app API contract", () => {
  it("returns only verified installations and matching repositories", async () => {
    state.session = {
      ...state.session,
      installationIds: [7, 8],
      repositories: [
        { installationId: 7, fullName: "octo/repo" },
        { installationId: 9, fullName: "octo/old" },
      ],
    };
    const res = response();
    await handler(request("", { op: "session" }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      user: { login: "octo" },
      installations: [
        { id: 7, account: "octo", type: "User", selection: "all" },
        { id: 8, account: "octo", type: "User", selection: "all" },
      ],
      repositories: [{ installationId: 7, fullName: "octo/repo" }],
      reauthRequired: false,
    });
  });
  it("returns a private cached badge and a public badge with the selected metric", async () => {
    const privateBadge = response();
    state.badge = { fullName: "octo/repo", isPrivate: true };
    await handler(request("", { op: "badge", name: "octo/repo", metric: "pr" }), privateBadge);
    expect(privateBadge.statusCode).toBe(200);
    expect(privateBadge.headers["Cache-Control"]).toBe("no-store");
    expect(String(privateBadge.body)).toContain("svg");
    const publicBadge = response();
    state.badge = {
      fullName: "octo/repo",
      isPrivate: false,
      shieldScore: 90,
      shieldGrade: "A",
      readinessPercent: 88,
      readinessGrade: "B",
    };
    await handler(request("", { op: "badge", name: "octo/repo", metric: "readiness" }), publicBadge);
    expect(publicBadge.headers["Cache-Control"]).toContain("public");
    expect(publicBadge.headers["Content-Type"]).toContain("image/svg+xml");
  });
  it("rejects invalid badge repository names and gracefully serves unavailable badges", async () => {
    const invalid = response();
    await handler(request("", { op: "badge", name: "../private" }), invalid);
    expect(invalid.statusCode).toBe(400);
    state.badge = undefined;
    delete process.env.GITHUB_APP_ID;
    delete process.env.GITHUB_APP_PRIVATE_KEY;
    const missing = response();
    await handler(request("", { op: "badge", name: "octo/repo", metric: "unknown" }), missing);
    expect(missing.statusCode).toBe(200);
    expect(missing.headers["Cache-Control"]).toBe("no-store");
  });
  it("discovers an uninstalled repository and fetches a newly installed public or private badge", async () => {
    state.badge = undefined;
    state.installation = null;
    const uninstalled = response();
    await handler(request("", { op: "badge", name: "octo/new", metric: "shield" }), uninstalled);
    expect(uninstalled.statusCode).toBe(200);
    expect(uninstalled.headers["Cache-Control"]).toBe("no-store");
    state.installation = { id: 12 };
    state.repositoryPrivate = false;
    const publicBadge = response();
    await handler(request("", { op: "badge", name: "octo/new", metric: "verified" }), publicBadge);
    expect(state.remoteShield).toHaveBeenCalled();
    expect(state.saveRepoBadge).toHaveBeenCalledWith(
      expect.objectContaining({ fullName: "octo/new", shieldScore: 88 }),
      600
    );
    state.installation = { id: 12 };
    state.repositoryPrivate = true;
    const privateBadge = response();
    await handler(request("", { op: "badge", name: "octo/hidden" }), privateBadge);
    expect(state.saveRepoBadge).toHaveBeenCalledWith(
      expect.objectContaining({ fullName: "octo/hidden", isPrivate: true }),
      600
    );
  });
  it("serves repository overview and records its badge", async () => {
    const res = response();
    await handler(request("", { op: "repo", name: "octo/repo" }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ repository: { fullName: "octo/repo" } });
    expect(state.saveRepoBadge).toHaveBeenCalled();
  });
  it("runs an allowed dashboard action and records the event", async () => {
    const res = response();
    await handler(
      request(JSON.stringify({ name: "octo/repo", action: "analyze" }), {
        method: "POST",
        op: "action",
        host: "example.test",
        origin: "https://example.test",
      }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(state.runDashboardAction).toHaveBeenCalled();
    expect(state.recordRepoEvent).toHaveBeenCalledWith("octo/repo", expect.objectContaining({ action: "analyze" }));
  });
  it("rejects cross-origin requests and missing repositories, and handles unsupported operations", async () => {
    const origin = response();
    await handler(request("{}", { method: "POST", op: "action", origin: "https://attacker.test" }), origin);
    expect(origin.statusCode).toBe(403);
    const missing = response();
    await handler(
      request(JSON.stringify({ name: "octo/missing", action: "repair" }), { method: "POST", op: "action" }),
      missing
    );
    expect(missing.statusCode).toBe(404);
    const unsupported = response();
    await handler(request("", { method: "DELETE", op: "action" }), unsupported);
    expect(unsupported.statusCode).toBe(405);
    expect(unsupported.headers.Allow).toBe("GET, POST");
  });
  it("validates action fields and maps permission and upstream errors to their HTTP statuses", async () => {
    const invalid = response();
    await handler(
      request(JSON.stringify({ name: "octo/repo", action: "delete" }), { method: "POST", op: "action" }),
      invalid
    );
    expect(invalid.statusCode).toBe(400);
    state.runDashboardAction.mockRejectedValueOnce(new Error("write access denied"));
    const forbidden = response();
    await handler(
      request(JSON.stringify({ name: "octo/repo", action: "repair" }), { method: "POST", op: "action" }),
      forbidden
    );
    expect(forbidden.statusCode).toBe(403);
    state.runDashboardAction.mockRejectedValueOnce(new Error("upstream unavailable"));
    const failed = response();
    await handler(
      request(JSON.stringify({ name: "octo/repo", action: "repair" }), { method: "POST", op: "action" }),
      failed
    );
    expect(failed.statusCode).toBe(502);
  });
});
