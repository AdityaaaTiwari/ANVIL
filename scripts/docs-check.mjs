import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** Drops everything between "<" and ">" for anchor slugs. Text only, never rendered as HTML. */
function stripTags(text) {
  let out = "";
  let inTag = false;
  for (const ch of text) {
    if (ch === "<") inTag = true;
    else if (ch === ">") inTag = false;
    else if (!inTag) out += ch;
  }
  return out;
}

const ROOT = process.cwd();
const IGNORE_DIRS = new Set(["node_modules", "dist", ".git", ".anvil"]);

function collectMarkdownFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectMarkdownFiles(full, out);
    else if (entry.name.endsWith(".md")) out.push(full);
  }
  return out;
}

/** GitHub-style heading anchor generator + HTML `<a id="...">` / `name=` / `<hN id="...">` extractor. */
function collectAnchors(markdown) {
  const anchors = new Set();
  const seenCounts = new Map();
  let inFence = false;
  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    for (const m of line.matchAll(/<(?:a|h[1-6])\s+(?:[^>]*?\b(?:id|name)\s*=\s*["']([^"']+)["'])/gi)) {
      anchors.add(m[1]);
    }
    const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (heading) {
      let text = stripTags(heading[1])
        .replace(/`([^`]*)`/g, "$1")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")

        .trim()
        .toLowerCase();
      text = text.replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-");
      const count = seenCounts.get(text) ?? 0;
      seenCounts.set(text, count + 1);
      anchors.add(count === 0 ? text : `${text}-${count}`);
    }
    const htmlHeading = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(line);
    if (htmlHeading) {
      const text = stripTags(htmlHeading[1])
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, "")
        .replace(/\s/g, "-");
      if (text) {
        const count = seenCounts.get(text) ?? 0;
        seenCounts.set(text, count + 1);
        anchors.add(count === 0 ? text : `${text}-${count}`);
      }
    }
  }
  return anchors;
}

function stripCodeBlocksAndInlineCode(markdown) {
  const lines = [];
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      lines.push("");
      continue;
    }
    lines.push(inFence ? "" : line.replace(/`[^`\n]+`/g, ""));
  }
  return lines.join("\n");
}

function parseCliCommands() {
  const cliSource = readFileSync(path.join(ROOT, "src", "cli.ts"), "utf8");
  const helpMatch = /const HELP = `([\s\S]*?)`\.trim\(\);/.exec(cliSource);
  if (!helpMatch) throw new Error("Could not parse HELP block from src/cli.ts");
  const commands = new Set(["help", "version"]);
  let inCommands = false;
  for (const rawLine of helpMatch[1].split(/\r?\n/)) {
    if (/^Commands:\s*$/.test(rawLine)) {
      inCommands = true;
      continue;
    }
    if (/^(?:Options|Examples):\s*$/.test(rawLine)) {
      inCommands = false;
      continue;
    }
    if (!inCommands) continue;
    const match = /^\s{2}([a-z][a-z0-9-]*)(?:\s|$)/.exec(rawLine);
    if (match) commands.add(match[1]);
  }
  return commands;
}

function isOlderMinor(major, minor, curMajor, curMinor) {
  return major < curMajor || (major === curMajor && minor < curMinor);
}

const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
const [curMajor, curMinor] = String(pkg.version).split(".").map(Number);
const validCommands = parseCliCommands();

const targetFiles = [path.join(ROOT, "README.md"), ...collectMarkdownFiles(path.join(ROOT, "docs"))];
const anchorCache = new Map();
function anchorsFor(file) {
  if (!anchorCache.has(file)) anchorCache.set(file, collectAnchors(readFileSync(file, "utf8")));
  return anchorCache.get(file);
}

const brokenLinks = [];
const unknownCommands = [];
const staleVersions = [];
const externalLinks = new Set();

function checkLinkTarget(sourceFile, rel, lineNumber, target) {
  if (!target || /^(?:mailto:|tel:|data:|javascript:)/i.test(target)) return;
  if (/^https?:\/\//i.test(target)) {
    externalLinks.add(target);
    return;
  }
  const hashIdx = target.indexOf("#");
  const rawPath = (hashIdx >= 0 ? target.slice(0, hashIdx) : target).split("?")[0];
  const anchor = hashIdx >= 0 ? target.slice(hashIdx + 1) : "";
  const resolved = rawPath ? path.resolve(path.dirname(sourceFile), rawPath) : sourceFile;
  if (!existsSync(resolved)) {
    brokenLinks.push(`${rel}:${lineNumber}: missing target '${target}'`);
    return;
  }
  if (anchor && statSync(resolved).isFile() && resolved.endsWith(".md")) {
    const anchors = anchorsFor(resolved);
    const decodedAnchor = decodeURIComponent(anchor).toLowerCase();
    if (!anchors.has(anchor) && !anchors.has(decodedAnchor)) {
      brokenLinks.push(`${rel}:${lineNumber}: missing anchor '#${anchor}' in '${target}'`);
    }
  }
}

for (const file of targetFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, "/");
  const raw = readFileSync(file, "utf8");
  const lines = raw.split(/\r?\n/);

  // 1. Check Markdown links/images + HTML href/src links outside code blocks/inline code.
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const scrubbed = line.replace(/`[^`\n]+`/g, "");
    for (const match of scrubbed.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      checkLinkTarget(file, rel, i + 1, match[1].replace(/^<|>$/g, ""));
    }
    for (const match of scrubbed.matchAll(/\b(?:href|src)\s*=\s*["']([^"']+)["']/gi)) {
      checkLinkTarget(file, rel, i + 1, match[1]);
    }
  }

  // 2. Check every `anvil <command>` named in docs/*.md (and docs guides/security).
  if (/^docs\/(?:[^/]+|guides\/[^/]+|security\/[^/]+)\.md$/.test(rel) && !rel.startsWith("docs/releases/")) {
    let fenceLang = "";
    let fenceOpen = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const fm = /^\s*```(\S*)/.exec(line);
      if (fm) {
        fenceOpen = !fenceOpen;
        fenceLang = fenceOpen ? fm[1].toLowerCase() : "";
        continue;
      }
      const candidates = [];
      if (fenceOpen) {
        if (!fenceLang || /^(?:sh|bash|zsh|shell|pwsh|powershell|console|text)$/.test(fenceLang)) {
          const shellLine = /^\s*(?:\$\s*)?anvil\s+([a-z][a-z0-9-]*)\b/.exec(line);
          if (shellLine) candidates.push(shellLine[1]);
        }
      } else {
        for (const m of line.matchAll(/`anvil\s+([a-z][a-z0-9-]*)\b[^`]*`/g)) {
          candidates.push(m[1]);
        }
      }
      for (const cmd of candidates) {
        if (!validCommands.has(cmd)) {
          unknownCommands.push(`${rel}:${i + 1}: unknown CLI command 'anvil ${cmd}'`);
        }
      }
    }
  }

  // 3. No version older than current minor appears as "latest", "New in", or current-release claim
  //    (excluding historical changelogs and release archives).
  if (!rel.startsWith("docs/releases/")) {
    const prose = stripCodeBlocksAndInlineCode(raw);
    // Patterns checked:
    //  - "latest [version] [is] vX.Y[.Z]" / "vX.Y[.Z] (latest|current)" / "is the latest"
    //  - "New in vX.Y[.Z]" / "What's new in vX.Y[.Z]"
    //  - "supported/verified in ANVIL vX.Y[.Z]" (including i18n equivalents)
    const versionPattern =
      /(?:(?:^|[\s(>])(?:latest(?:\s+version)?|new in|what(?:'s| is) new in|current(?:ly)?|supported in ANVIL|verified and supported in ANVIL|verificado y soportado en ANVIL|एएनवीआईएल|ANVIL v?\d+\.\d+\.\d+\s+(?: में | で| no | 中))\s*(?:is|:|—|-)?\s*v?(\d+)\.(\d+)(?:\.\d+)?|v?(\d+)\.(\d+)(?:\.\d+)?\s*(?:\((?:latest|current)\)|\bis the latest\b)|\bsupported in ANVIL\s+v(\d+)\.(\d+)(?:\.\d+)?|\bANVIL\s+v(\d+)\.(\d+)\.\d+\s*:)/gi;
    const proseLines = prose.split(/\r?\n/);
    for (let i = 0; i < proseLines.length; i++) {
      for (const m of proseLines[i].matchAll(versionPattern)) {
        const maj = Number(m[1] ?? m[3] ?? m[5] ?? m[7]);
        const min = Number(m[2] ?? m[4] ?? m[6] ?? m[8]);
        if (Number.isFinite(maj) && Number.isFinite(min) && isOlderMinor(maj, min, curMajor, curMinor)) {
          staleVersions.push(
            `${rel}:${i + 1}: stale version claim '${m[0].trim()}' (current minor ${curMajor}.${curMinor})`
          );
        }
      }
    }
  }
}

console.log(`Checked ${targetFiles.length} Markdown files (${validCommands.size} CLI commands from src/cli.ts).`);
console.log(`External http(s) links found (${externalLinks.size} unique, not fetched offline):`);
for (const url of [...externalLinks].sort()) console.log(`  - ${url}`);

if (brokenLinks.length) {
  console.error(`\nBroken links / missing anchors (${brokenLinks.length}):`);
  for (const item of brokenLinks) console.error(`  ${item}`);
}
if (unknownCommands.length) {
  console.error(`\nUnknown anvil commands in docs (${unknownCommands.length}):`);
  for (const item of unknownCommands) console.error(`  ${item}`);
}
if (staleVersions.length) {
  console.error(`\nStale version claims (${staleVersions.length}):`);
  for (const item of staleVersions) console.error(`  ${item}`);
}

if (brokenLinks.length || unknownCommands.length || staleVersions.length) {
  process.exit(1);
}
console.log("\ndocs:check passed cleanly.");
