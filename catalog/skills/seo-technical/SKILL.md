---
description: Implement technical SEO foundations with canonical links, structured JSON-LD, crawlable HTML, sitemaps, and redirects
profile: standard
tags: seo, web, frontend, metadata
---

# Technical SEO

Use when shipping public marketing sites, docs portals, product catalogs, or content pages meant for search indexing.

## Indexing and metadata
- Emit an absolute self-referencing `<link rel="canonical">` on every indexable route to avoid duplicate URL splitting from query parameters or trailing slashes.
- Serve complete `<title>`, meta description, Open Graph, and JSON-LD structured data in the initial SSR/static HTML rather than injecting them asynchronously.
- Gate staging/preview domains with `X-Robots-Tag: noindex` headers or auth so test deployments are never indexed.

## Crawlability and links
- Maintain valid `robots.txt` rules without blocking CSS/JS chunks needed to render content, alongside segmented XML `<sitemap>` indexes listing only `200` canonical URLs.
- Use `301`/`308` redirects directly for moved slugs (avoid multi-hop chains) and return genuine `404`/`410` statuses for missing pages instead of soft-200 error pages.

## Verify
Inspect initial SSR HTML without JavaScript enabled, validate JSON-LD syntax, and crawl sitemap URLs checking HTTP status codes and canonical consistency.
