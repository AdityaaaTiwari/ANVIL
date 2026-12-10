import { afterEach, describe, expect, it } from "vitest";
import type { VercelRequest, VercelResponse } from "../api/_lib/vercel-types.js";
import handler from "../api/github/webhook.js";

const originalSecret = process.env.GITHUB_WEBHOOK_SECRET;
const originalAppId = process.env.GITHUB_APP_ID;
afterEach(() => {
  if (originalSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
  else process.env.GITHUB_WEBHOOK_SECRET = originalSecret;
  if (originalAppId === undefined) delete process.env.GITHUB_APP_ID;
  else process.env.GITHUB_APP_ID = originalAppId;
});

function response() {
  const headers: Record<string, string | string[]> = {};
  const res = {
    headers,
    statusCode: 0,
    body: undefined as unknown,
    setHeader(name: string, value: string | string[]) {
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
    redirect() {
      return res;
    },
  };
  return res as typeof res & VercelResponse;
}

describe("GitHub webhook signature contract", () => {
  it("rejects an invalid signature before parsing or dispatching an event", async () => {
    process.env.GITHUB_WEBHOOK_SECRET = "test-secret";
    process.env.GITHUB_APP_ID = "123";
    const req: VercelRequest = {
      method: "POST",
      headers: { "x-hub-signature-256": `sha256=${"0".repeat(64)}`, "x-github-event": "installation" },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from("not json");
      },
    };
    const res = response();
    await handler(req, res);
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: "Invalid webhook signature" });
  });
});
