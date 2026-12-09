import { afterEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "../api/_lib/vercel-types.js";

vi.mock("../api/_lib/github-auth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/_lib/github-auth.js")>();
  return {
    ...actual,
    readSession: async () => ({ login: "octo", userId: 1, installationIds: [], repositories: [] }),
  };
});

const { default: handler } = await import("../api/app.js");

function request(body: string | Buffer): VercelRequest {
  const chunks = [Buffer.isBuffer(body) ? body : Buffer.from(body)];
  return {
    method: "POST",
    headers: {},
    query: { op: "action" },
    async *[Symbol.asyncIterator]() {
      yield* chunks;
    },
  };
}

function response() {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    setHeader: () => undefined,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      return res;
    },
    redirect() {
      return res;
    },
  };
  return res as typeof res & VercelResponse;
}

afterEach(() => vi.restoreAllMocks());

describe("POST /api/app?op=action request errors", () => {
  it("returns 400 (not 502) for a body that is not valid JSON", async () => {
    const res = response();
    await handler(request("{not json"), res);
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: "Request body is not valid JSON" });
  });

  it("returns 413 (not 502) for a body over 16 KiB", async () => {
    const res = response();
    await handler(request(Buffer.alloc(16 * 1024 + 1, "a")), res);
    expect(res.statusCode).toBe(413);
  });

  it.each(["null", "[]", '"text"', "42"])("returns 400 when the JSON body is %s instead of an object", async (body) => {
    const res = response();
    await handler(request(body), res);
    expect(res.statusCode).toBe(400);
  });

  it("still validates the fields of a well-formed body", async () => {
    const res = response();
    await handler(request(JSON.stringify({ name: "octo/repo", action: "delete" })), res);
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: "Use { name: owner/repo, action: analyze | repair }" });
  });
});
