import { maskSecret, scanText, type AppFinding, type TextScanResult } from "./text-scan.js";

/**
 * Pure-TypeScript HTTP Archive (.har) inspector.
 * Audits cleartext requests, masked auth/API-key/cookie headers, query secrets,
 * insecure Set-Cookie flags, response-body secrets, and first/third-party hosts.
 */

export interface HarReportSummary {
  requests: number;
  hosts: number;
  firstPartyHost?: string | undefined;
  thirdPartyHosts: string[];
  insecureHttpRequests: number;
  sensitiveHeaders: string[];
  weakCookies: string[];
  querySecrets: string[];
  creator?: string | undefined;
}

export interface HarInspectionResult {
  summary: HarReportSummary;
  findings: AppFinding[];
}

interface HarNameValue {
  name?: unknown;
  value?: unknown;
}

interface HarCookie {
  name?: unknown;
  httpOnly?: unknown;
  secure?: unknown;
}

interface HarEntry {
  request?: {
    url?: unknown;
    headers?: unknown;
    queryString?: unknown;
  };
  response?: {
    headers?: unknown;
    cookies?: unknown;
    content?: {
      text?: unknown;
      encoding?: unknown;
      mimeType?: unknown;
    };
  };
}

interface HarDocument {
  log?: {
    creator?: { name?: unknown; version?: unknown };
    entries?: unknown;
  };
}

const MAX_ENTRIES = 100_000;
const MAX_SCAN_BODY_BYTES = 64 * 1024 * 1024;

const SENSITIVE_PARAM_PATTERN =
  /^(?:api[-_]?key|access[-_]?token|id[-_]?token|refresh[-_]?token|token|secret|client[-_]?secret|password|passwd|pwd|auth|authorization|jwt|session|session[-_]?id|sid|private[-_]?key|sig|signature)$/i;

const TEXTUAL_MIME_PATTERN = /(?:json|javascript|ecmascript|xml|html|text\/|x-www-form-urlencoded|yaml)/i;

function isSensitiveHeader(nameLower: string): boolean {
  if (
    nameLower === "authorization" ||
    nameLower === "proxy-authorization" ||
    nameLower === "cookie" ||
    nameLower === "set-cookie" ||
    nameLower === "cookie2"
  ) {
    return true;
  }
  if (nameLower.includes("api-key") || nameLower.includes("apikey") || nameLower.includes("api_key")) return true;
  if (/^x-(?:api|auth|access|secret|client|session|token|csrf|xsrf|amz-security)(?:[-_]|$)/.test(nameLower)) {
    return true;
  }
  return /(?:^|[-_])(?:auth|access|secret|private|session|bearer)[-_]?(?:key|token|secret)$/.test(nameLower);
}

function maskHeaderValue(nameLower: string, rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return "****";
  if (nameLower === "authorization" || nameLower === "proxy-authorization") {
    const space = trimmed.indexOf(" ");
    if (space > 0 && space < 16) {
      const scheme = trimmed.slice(0, space);
      const rest = trimmed.slice(space + 1).trim();
      return `${scheme} ${maskSecret(rest)}`;
    }
    return maskSecret(trimmed);
  }
  if (nameLower === "cookie" || nameLower === "cookie2") {
    const pairs = trimmed
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean);
    const masked = pairs.slice(0, 3).map((pair) => {
      const eq = pair.indexOf("=");
      return eq > 0 ? `${pair.slice(0, eq).trim()}=${maskSecret(pair.slice(eq + 1).trim())}` : maskSecret(pair);
    });
    return pairs.length > 3 ? `${masked.join("; ")}; +${pairs.length - 3} more` : masked.join("; ");
  }
  if (nameLower === "set-cookie") {
    const firstPair = trimmed.split(";")[0]?.trim() ?? trimmed;
    const eq = firstPair.indexOf("=");
    if (eq > 0) {
      const cookieName = firstPair.slice(0, eq).trim();
      const cookieVal = firstPair.slice(eq + 1).trim();
      return `${cookieName}=${maskSecret(cookieVal)}`;
    }
    return maskSecret(firstPair);
  }
  return maskSecret(trimmed);
}

function parseSetCookieWeakness(rawValue: string): { name: string; missing: string[] } | undefined {
  const parts = rawValue.split(";");
  const pair = parts[0]?.trim() ?? "";
  const eq = pair.indexOf("=");
  const name = (eq >= 0 ? pair.slice(0, eq) : pair).trim() || "(unnamed)";
  const attrs = new Set(parts.slice(1).map((part) => part.trim().toLowerCase()));
  const missing: string[] = [];
  if (!attrs.has("secure")) missing.push("Secure");
  if (!attrs.has("httponly")) missing.push("HttpOnly");
  return missing.length ? { name, missing } : undefined;
}

/** True when a buffer looks like JSON containing a HAR `log.entries` array. */
export function isHarJson(buffer: Buffer): boolean {
  if (buffer.length > 96 * 1024 * 1024) return false;
  const head = buffer.toString("utf8", 0, Math.min(buffer.length, 4096)).trimStart();
  if (!head.startsWith("{") || buffer.indexOf('"entries"') === -1) return false;
  try {
    const parsed = JSON.parse(buffer.toString("utf8")) as HarDocument;
    return Boolean(parsed?.log && Array.isArray(parsed.log.entries));
  } catch {
    return false;
  }
}

/** Parse and audit a HAR JSON capture without ever exposing raw header, cookie, or query secrets. */
export function inspectHarBuffer(buffer: Buffer, scan: TextScanResult): HarInspectionResult {
  let parsed: HarDocument;
  try {
    parsed = JSON.parse(buffer.toString("utf8")) as HarDocument;
  } catch {
    throw new Error("HAR file is not valid JSON");
  }
  if (!parsed?.log || !Array.isArray(parsed.log.entries)) {
    throw new Error("Not a valid HAR archive (missing log.entries array)");
  }

  const entries = parsed.log.entries.slice(0, MAX_ENTRIES) as HarEntry[];
  const hostCounts = new Map<string, number>();
  const headerCounts = new Map<string, { displayName: string; count: number; sample: string }>();
  const weakCookies: string[] = [];
  const weakCookieSeen = new Set<string>();
  const querySecrets: string[] = [];
  const querySecretSeen = new Set<string>();
  let insecureHttpRequests = 0;
  let bodyBudget = MAX_SCAN_BODY_BYTES;

  const recordHeader = (rawName: unknown, rawValue: unknown) => {
    if (typeof rawName !== "string" || typeof rawValue !== "string") return;
    const nameLower = rawName.trim().toLowerCase();
    if (!isSensitiveHeader(nameLower)) return;
    const existing = headerCounts.get(nameLower);
    if (existing) {
      existing.count += 1;
    } else {
      headerCounts.set(nameLower, {
        displayName: rawName.trim(),
        count: 1,
        sample: maskHeaderValue(nameLower, rawValue),
      });
    }
  };

  for (const entry of entries) {
    let host = "";
    let urlLabel = "har-entry";
    if (typeof entry.request?.url === "string") {
      try {
        const url = new URL(entry.request.url);
        host = url.hostname.toLowerCase();
        urlLabel = `${host}${url.pathname}`;
        if (host) {
          hostCounts.set(host, (hostCounts.get(host) ?? 0) + 1);
          scan.hosts.set(host, (scan.hosts.get(host) ?? 0) + 1);
        }
        if (url.protocol === "http:") {
          insecureHttpRequests += 1;
          if (host && !/^(10|127|192\.168)\./.test(host) && host !== "localhost") {
            scan.insecureHttpHosts.add(host);
          }
        }
        if (url.search) {
          scanText(`query:${urlLabel}`, url.search, scan);
          for (const [param, value] of url.searchParams.entries()) {
            if (!value || !SENSITIVE_PARAM_PATTERN.test(param)) continue;
            const entryText = `${param}=${maskSecret(value)} (${host || "url"})`;
            if (!querySecretSeen.has(entryText) && querySecrets.length < 25) {
              querySecretSeen.add(entryText);
              querySecrets.push(entryText);
            }
          }
        }
      } catch {
        /* ignore relative or malformed request URL */
      }
    }

    if (Array.isArray(entry.request?.queryString)) {
      for (const item of entry.request.queryString as HarNameValue[]) {
        if (typeof item?.name !== "string" || typeof item?.value !== "string" || !item.value) continue;
        scanText(`query:${urlLabel}`, `${item.name}=${item.value}`, scan);
        if (SENSITIVE_PARAM_PATTERN.test(item.name)) {
          const entryText = `${item.name}=${maskSecret(item.value)} (${host || "url"})`;
          if (!querySecretSeen.has(entryText) && querySecrets.length < 25) {
            querySecretSeen.add(entryText);
            querySecrets.push(entryText);
          }
        }
      }
    }

    if (Array.isArray(entry.request?.headers)) {
      for (const hdr of entry.request.headers as HarNameValue[]) recordHeader(hdr?.name, hdr?.value);
    }

    const cookiesFromSetHeader = new Set<string>();
    if (Array.isArray(entry.response?.headers)) {
      for (const hdr of entry.response.headers as HarNameValue[]) {
        recordHeader(hdr?.name, hdr?.value);
        if (
          typeof hdr?.name === "string" &&
          hdr.name.trim().toLowerCase() === "set-cookie" &&
          typeof hdr.value === "string"
        ) {
          const weakness = parseSetCookieWeakness(hdr.value);
          if (weakness) {
            cookiesFromSetHeader.add(weakness.name);
            const label = `${weakness.name} (${host || "?"}: missing ${weakness.missing.join(", ")})`;
            if (!weakCookieSeen.has(label) && weakCookies.length < 30) {
              weakCookieSeen.add(label);
              weakCookies.push(label);
            }
          }
        }
      }
    }

    if (Array.isArray(entry.response?.cookies)) {
      for (const cookie of entry.response.cookies as HarCookie[]) {
        if (typeof cookie?.name !== "string" || !cookie.name || cookiesFromSetHeader.has(cookie.name)) continue;
        const missing: string[] = [];
        if (cookie.secure !== true) missing.push("Secure");
        if (cookie.httpOnly !== true) missing.push("HttpOnly");
        if (missing.length) {
          const label = `${cookie.name} (${host || "?"}: missing ${missing.join(", ")})`;
          if (!weakCookieSeen.has(label) && weakCookies.length < 30) {
            weakCookieSeen.add(label);
            weakCookies.push(label);
          }
        }
      }
    }

    const content = entry.response?.content;
    if (typeof content?.text === "string" && content.text.length > 0 && bodyBudget > 0) {
      let bodyText: string | undefined;
      if (content.encoding === "base64") {
        if (TEXTUAL_MIME_PATTERN.test(String(content.mimeType ?? ""))) {
          try {
            bodyText = Buffer.from(content.text, "base64").toString("utf8");
          } catch {
            bodyText = undefined;
          }
        }
      } else {
        bodyText = content.text;
      }
      if (bodyText && bodyText.length <= bodyBudget) {
        bodyBudget -= bodyText.length;
        scanText(`response:${urlLabel}`, bodyText, scan);
      }
    }
  }

  const rankedHosts = [...hostCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const firstPartyHost = rankedHosts[0]?.[0];
  const thirdPartyHosts = rankedHosts.slice(1).map(([h]) => h);
  const sensitiveHeaders = [...headerCounts.values()].map(
    (item) => `${item.displayName} (×${item.count}): ${item.sample}`
  );

  const findings: AppFinding[] = [];
  if (sensitiveHeaders.length > 0) {
    findings.push({
      ruleId: "ANVIL-APP-HAR-SENSITIVE-HEADER",
      severity: "high",
      file: "(har headers)",
      message: `Sensitive headers captured in HAR (masked): ${sensitiveHeaders.slice(0, 6).join("; ")}${sensitiveHeaders.length > 6 ? "; …" : ""}`,
      remediation:
        "Scrub Authorization, Cookie, Set-Cookie and API-key headers before sharing HAR files and rotate exposed credentials.",
    });
  }
  if (querySecrets.length > 0) {
    findings.push({
      ruleId: "ANVIL-APP-HAR-QUERY-SECRET",
      severity: "high",
      file: "(har query strings)",
      message: `Sensitive credentials passed in query strings (masked): ${querySecrets.slice(0, 5).join(", ")}${querySecrets.length > 5 ? ", …" : ""}`,
      remediation:
        "Move tokens and API keys out of URL query parameters into short-lived request headers and rotate any captured values.",
    });
  }
  if (weakCookies.length > 0) {
    findings.push({
      ruleId: "ANVIL-APP-HAR-INSECURE-COOKIE",
      severity: "medium",
      file: "(har responses)",
      message: `Cookies set without Secure or HttpOnly: ${weakCookies.slice(0, 6).join("; ")}${weakCookies.length > 6 ? "; …" : ""}`,
      remediation: "Add Secure and HttpOnly attributes to session and authentication Set-Cookie headers.",
    });
  }

  return {
    summary: {
      requests: entries.length,
      hosts: hostCounts.size,
      firstPartyHost,
      thirdPartyHosts: thirdPartyHosts.slice(0, 40),
      insecureHttpRequests,
      sensitiveHeaders,
      weakCookies,
      querySecrets,
      creator: typeof parsed.log.creator?.name === "string" ? parsed.log.creator.name : undefined,
    },
    findings,
  };
}
