import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";

/**
 * Detects the technologies a project uses (frameworks, databases, infrastructure, services), so
 * `anvil install` adds only the catalog skills that apply. Every skill loaded into an agent costs
 * context in every session; a Laravel skill in a Go repo is pure cost.
 *
 * Detection is read-only and bounded: it reads a few well-known manifest files from the project
 * root and lists at most a few hundred directory entries, three levels deep.
 */

/** Dependency name (exact, or a prefix ending in "/") → technology id. */
const NPM_DEPS: Array<[string, string]> = [
  ["next", "nextjs"],
  ["react-native", "react-native"],
  ["expo", "react-native"],
  ["astro", "astro"],
  ["@remix-run/", "remix"],
  ["svelte", "svelte"],
  ["@sveltejs/kit", "svelte"],
  ["solid-js", "solidjs"],
  ["electron", "electron"],
  ["@nestjs/core", "nestjs"],
  ["prisma", "prisma"],
  ["@prisma/client", "prisma"],
  ["drizzle-orm", "drizzle"],
  ["tailwindcss", "tailwind"],
  ["@playwright/test", "playwright"],
  ["playwright", "playwright"],
  ["storybook", "storybook"],
  ["@storybook/", "storybook"],
  ["stripe", "stripe"],
  ["@stripe/", "stripe"],
  ["firebase", "firebase"],
  ["firebase-admin", "firebase"],
  ["@supabase/supabase-js", "supabase"],
  ["pg", "postgres"],
  ["postgres", "postgres"],
  ["@neondatabase/serverless", "postgres"],
  ["mysql", "mysql"],
  ["mysql2", "mysql"],
  ["better-sqlite3", "sqlite"],
  ["sqlite3", "sqlite"],
  ["redis", "redis"],
  ["ioredis", "redis"],
  ["kafkajs", "kafka"],
  ["amqplib", "rabbitmq"],
  ["nats", "nats"],
  ["@temporalio/", "temporal"],
  ["graphql", "graphql"],
  ["@apollo/server", "graphql"],
  ["@grpc/grpc-js", "grpc"],
  ["@elastic/elasticsearch", "elasticsearch"],
  ["@clickhouse/client", "clickhouse"],
  ["duckdb", "duckdb"],
  ["@duckdb/", "duckdb"],
  ["wrangler", "cloudflare"],
  ["htmx.org", "htmx"],
  ["@opentelemetry/", "opentelemetry"],
  ["prom-client", "prometheus"],
  ["@modelcontextprotocol/sdk", "mcp"],
  ["openai", "llm"],
  ["@anthropic-ai/sdk", "llm"],
  ["@google/genai", "llm"],
  ["langchain", "llm"],
  ["@langchain/", "llm"],
  ["ai", "llm"],
  ["@ai-sdk/", "llm"],
  ["aws-sdk", "aws"],
  ["@aws-sdk/", "aws"],
  ["aws-cdk-lib", "aws"],
  ["@pulumi/pulumi", "pulumi"],
  ["@paypal/", "payments"],
  ["braintree", "payments"],
  ["@adyen/", "payments"],
];

/** Lowercased word in a Python / Ruby / PHP / Go / Rust / .NET / JVM manifest → technology id. */
const MANIFEST_WORDS: Array<[RegExp, string]> = [
  [/\bflask\b/, "flask"],
  [/\bdjango\b/, "django"],
  [/\bfastapi\b/, "fastapi"],
  [/\btorch\b|\btensorflow\b|\bscikit-learn\b|\bjax\b|\btransformers\b|\bxgboost\b|\blightgbm\b/, "ml"],
  [/\blaravel\/framework\b/, "laravel"],
  [/\bspring-boot\b/, "spring"],
  [/gem\s+["']rails["']/, "rails"],
  [/\bapache-airflow\b/, "airflow"],
  [/\bdbt-(?:core|postgres|snowflake|bigquery|duckdb)\b/, "dbt"],
  [
    /\bpsycopg2?(?:-binary)?\b|\basyncpg\b|\bnpgsql\b|\bgithub\.com\/jackc\/pgx\b|\btokio-postgres\b|\borg\.postgresql\b/,
    "postgres",
  ],
  [/\bmysqlclient\b|\bpymysql\b|\bmysql-connector\b|\bgo-sql-driver\/mysql\b/, "mysql"],
  [/\bredis\b/, "redis"],
  [/\bkafka-python\b|\bconfluent-kafka\b|\bsegmentio\/kafka-go\b|\bspring-kafka\b|\brdkafka\b/, "kafka"],
  [/\bpika\b|\baio-pika\b|\bbunny\b|\bphp-amqplib\b/, "rabbitmq"],
  [/\bnats-py\b|\bnats\.go\b|\bnats-io\b/, "nats"],
  [/\btemporalio\b|\bgo\.temporal\.io\b/, "temporal"],
  [/\bgrpcio\b|\bgoogle\.golang\.org\/grpc\b|\btonic\b|\bgrpc\.aspnetcore\b/, "grpc"],
  [/\belasticsearch\b/, "elasticsearch"],
  [/\bclickhouse/, "clickhouse"],
  [/\bduckdb\b/, "duckdb"],
  [/\bopentelemetry/, "opentelemetry"],
  [/\bprometheus[-_]client\b|\bprometheus\/client_golang\b/, "prometheus"],
  [/\bstripe\b/, "stripe"],
  [/\bpaypal|\bbraintree\b|\badyen\b/, "payments"],
  [/\bfirebase-admin\b/, "firebase"],
  [/\bsupabase\b/, "supabase"],
  [/\bopenai\b|\banthropic\b|\blangchain\b|\bllama-index\b|\blitellm\b/, "llm"],
  [/\bmcp\b|\bmodelcontextprotocol\b/, "mcp"],
  [/\bboto3\b|\baws-sdk-go\b|\baws-sdk\b/, "aws"],
  [/\baxum\b/, "axum"],
  [/\bmicrosoft\.entityframeworkcore\b/, "efcore"],
  [/\bsymfony\/(?:framework-bundle|http-kernel)\b/, "symfony"],
];

const MANIFESTS = [
  "requirements.txt",
  "requirements-dev.txt",
  "pyproject.toml",
  "Pipfile",
  "Gemfile",
  "composer.json",
  "go.mod",
  "Cargo.toml",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "mix.exs",
  "pubspec.yaml",
];

/** File or directory name (exact) → technology id, found anywhere within the scan depth. */
const FILE_NAMES: Record<string, string> = {
  Dockerfile: "docker",
  "docker-compose.yml": "docker",
  "docker-compose.yaml": "docker",
  "compose.yaml": "docker",
  "Chart.yaml": "helm",
  "Pulumi.yaml": "pulumi",
  "ansible.cfg": "ansible",
  Caddyfile: "caddy",
  "nginx.conf": "nginx",
  "envoy.yaml": "envoy",
  "dbt_project.yml": "dbt",
  "wrangler.toml": "cloudflare",
  "wrangler.jsonc": "cloudflare",
  "firebase.json": "firebase",
  "schema.prisma": "prisma",
  "bun.lockb": "bun",
  "bun.lock": "bun",
  "deno.json": "deno",
  "deno.jsonc": "deno",
  "mix.exs": "elixir",
  "AndroidManifest.xml": "android",
  "serverless.yml": "aws",
  "cdk.json": "aws",
  "skaffold.yaml": "kubernetes",
  "kustomization.yaml": "kubernetes",
};

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".anvil",
  ".next",
  ".turbo",
  "vendor",
  "target",
  ".venv",
  "venv",
]);
const MAX_ENTRIES = 600;
const MAX_DEPTH = 3;
const MAX_MANIFEST_BYTES = 512 * 1024;

/** Technologies that imply a broader one, so a skill tagged with the broader id applies too. */
const IMPLIES: Record<string, string[]> = {
  stripe: ["payments"],
  helm: ["kubernetes"],
  supabase: ["postgres"],
};

async function readSmall(file: string): Promise<string | undefined> {
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > MAX_MANIFEST_BYTES) return undefined;
    return await readFile(file, "utf8");
  } catch {
    return undefined;
  }
}

function npmTechnologies(text: string, found: Set<string>): void {
  let deps: Record<string, unknown> = {};
  try {
    const pkg = JSON.parse(text) as Record<string, unknown>;
    for (const key of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      const section = pkg[key];
      if (section && typeof section === "object" && !Array.isArray(section)) deps = { ...deps, ...section };
    }
    const manifest = pkg["manifest_version"];
    if (typeof manifest === "number") found.add("chrome-extension");
  } catch {
    return;
  }
  for (const name of Object.keys(deps)) {
    for (const [dep, tech] of NPM_DEPS) {
      if (dep.endsWith("/") ? name.startsWith(dep) : name === dep) found.add(tech);
    }
  }
}

async function scanTree(root: string, found: Set<string>): Promise<void> {
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  let seen = 0;
  while (queue.length > 0 && seen < MAX_ENTRIES) {
    const current = queue.shift()!;
    let entries;
    try {
      entries = await readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (seen++ >= MAX_ENTRIES) break;
      const name = entry.name;
      if (entry.isDirectory()) {
        if (name === "workflows" && path.basename(current.dir) === ".github") found.add("github-actions");
        if (name === "supabase" && current.depth === 0) found.add("supabase");
        const descend =
          current.depth < MAX_DEPTH && !IGNORED_DIRS.has(name) && (!name.startsWith(".") || name === ".github");
        if (descend) queue.push({ dir: path.join(current.dir, name), depth: current.depth + 1 });
        continue;
      }
      if (!entry.isFile()) continue;
      const tech = FILE_NAMES[name];
      if (tech) found.add(tech);
      if (/\.tf$/i.test(name)) found.add("terraform");
      if (/\.proto$/i.test(name)) found.add("grpc");
      if (/\.csproj$/i.test(name)) {
        const text = await readSmall(path.join(current.dir, name));
        if (text) for (const [pattern, id] of MANIFEST_WORDS) if (pattern.test(text.toLowerCase())) found.add(id);
      }
      if (name === "manifest.json" && current.depth <= 1) {
        const text = await readSmall(path.join(current.dir, name));
        if (text && /"manifest_version"\s*:\s*[23]\b/.test(text)) found.add("chrome-extension");
      }
      if (
        /^(?:deployment|service|ingress|statefulset)s?\.ya?ml$/i.test(name) ||
        (/\.ya?ml$/i.test(name) && /^(?:k8s|kubernetes|manifests|deploy)$/i.test(path.basename(current.dir)))
      ) {
        const text = await readSmall(path.join(current.dir, name));
        if (
          text &&
          /^\s*apiVersion:\s*\S+[\s\S]*?^\s*kind:\s*(?:Deployment|StatefulSet|Service|Ingress|CronJob|DaemonSet)\b/m.test(
            text
          )
        ) {
          found.add("kubernetes");
        }
      }
      if (/\.html?$/i.test(name) && current.depth <= 2) {
        const text = await readSmall(path.join(current.dir, name));
        if (text && /\bhx-(?:get|post|put|patch|delete|target|swap)=/.test(text)) found.add("htmx");
      }
      if (name === "playbook.yml" || name === "site.yml") found.add("ansible");
    }
  }
}

/** Technology ids for `projectRoot`, sorted. Never throws. */
export async function detectProjectStack(projectRoot: string): Promise<string[]> {
  const found = new Set<string>();
  const pkg = await readSmall(path.join(projectRoot, "package.json"));
  if (pkg) npmTechnologies(pkg, found);
  for (const manifest of MANIFESTS) {
    const text = await readSmall(path.join(projectRoot, manifest));
    if (!text) continue;
    const lower = text.toLowerCase();
    for (const [pattern, tech] of MANIFEST_WORDS) if (pattern.test(lower)) found.add(tech);
  }
  await scanTree(projectRoot, found);
  for (const tech of [...found]) for (const implied of IMPLIES[tech] ?? []) found.add(implied);
  return [...found].sort();
}

/** Every technology id detectProjectStack can return. Catalog `languages:` values must be one of these or a language. */
export const STACK_IDS: ReadonlySet<string> = new Set([
  ...NPM_DEPS.map(([, id]) => id),
  ...MANIFEST_WORDS.map(([, id]) => id),
  ...Object.values(FILE_NAMES),
  ...Object.values(IMPLIES).flat(),
  "terraform",
  "grpc",
  "github-actions",
  "supabase",
  "chrome-extension",
  "kubernetes",
  "htmx",
  "ansible",
]);
