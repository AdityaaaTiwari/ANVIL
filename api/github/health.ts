import { redisCommand } from "../_lib/github-app.js";
import type { VercelRequest, VercelResponse } from "../_lib/vercel-types.js";

export default async function handler(_req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const configured = Boolean(
    process.env.GITHUB_APP_SLUG &&
    process.env.GITHUB_APP_ID &&
    process.env.GITHUB_APP_PRIVATE_KEY &&
    process.env.GITHUB_WEBHOOK_SECRET &&
    process.env.GITHUB_CLIENT_ID &&
    process.env.GITHUB_CLIENT_SECRET &&
    (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL) &&
    (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN)
  );
  // Events and badges are lost without storage, so an unreachable one is not healthy.
  const stored =
    configured &&
    (await redisCommand(["PING"]).then(
      () => true,
      () => false
    ));
  return res.status(configured && stored ? 200 : 503).json({
    status: !configured ? "setup_required" : stored ? "configured" : "storage_unavailable",
    message: !configured
      ? "One or more GitHub App backend environment variables are missing."
      : stored
        ? "GitHub App backend environment variables are present."
        : "The storage for events, badges and sessions does not answer.",
  });
}
