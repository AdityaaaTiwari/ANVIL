import { configured, setupError } from "../_lib/github-setup.js";
import type { VercelRequest, VercelResponse } from "../_lib/vercel-types.js";

export default function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const slug = process.env.GITHUB_APP_SLUG;
  if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
    return setupError(req, res, "GitHub App setup is incomplete");
  }
  if (!configured()) {
    return setupError(req, res, "GitHub App backend configuration is incomplete");
  }
  return res.redirect(302, `https://github.com/apps/${slug}/installations/new`);
}
