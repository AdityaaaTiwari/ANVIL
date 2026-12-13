import type { VercelRequest, VercelResponse } from "./vercel-types.js";

export function configured(): boolean {
  return Boolean(
    /^[a-z0-9-]+$/.test(process.env.GITHUB_APP_SLUG ?? "") &&
    process.env.GITHUB_APP_ID &&
    process.env.GITHUB_APP_PRIVATE_KEY &&
    process.env.GITHUB_WEBHOOK_SECRET &&
    process.env.GITHUB_CLIENT_ID &&
    process.env.GITHUB_CLIENT_SECRET &&
    (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL) &&
    (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN)
  );
}

export function setupError(req: VercelRequest, res: VercelResponse, error: string) {
  const accept = [req.headers.accept].flat().join(",");
  const html = accept.split(",").some((range) => {
    const [type, ...params] = range.split(";");
    return type?.trim().toLowerCase() === "text/html" && !params.some((p) => /^\s*q\s*=\s*0(?:\.0*)?\s*$/i.test(p));
  });
  res.setHeader("Vary", "Accept");
  res.status(503);
  if (!html || !res.send) return res.json({ error });
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.send(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ANVIL · GitHub App unavailable</title>
<main><h1>GitHub App setup is incomplete</h1>
<p>ANVIL could not connect to GitHub. Try again later or ask the ANVIL operator to check the app settings and storage connection.</p>
<a href="/app/">Back to the Control Center</a></main></html>`);
}
