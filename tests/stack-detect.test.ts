import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadHarnessCatalog, selectCatalogItems } from "../src/core/harness-catalog.js";
import { buildInstallPlan } from "../src/core/harness-installer/renderers.js";
import { STACK_IDS, detectProjectStack } from "../src/core/stack-detect.js";

const LANGUAGES = new Set([
  "typescript",
  "javascript",
  "python",
  "golang",
  "rust",
  "java",
  "php",
  "ruby",
  "swift",
  "dart",
  "kotlin",
  "csharp",
  "react",
  "vue",
]);

let root: string | undefined;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  root = undefined;
});

async function project(files: Record<string, string>): Promise<string> {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-stack-")));
  for (const [file, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), content);
  }
  return root;
}

describe("detectProjectStack", () => {
  it("finds nothing in an empty project", async () => {
    expect(await detectProjectStack(await project({}))).toEqual([]);
  });

  it("reads npm dependencies, scoped prefixes and implied technologies", async () => {
    const dir = await project({
      "package.json": JSON.stringify({
        dependencies: { next: "15", stripe: "17", "@prisma/client": "6", "@temporalio/client": "1" },
        devDependencies: { "@playwright/test": "1", tailwindcss: "4" },
      }),
    });
    expect(await detectProjectStack(dir)).toEqual([
      "nextjs",
      "payments",
      "playwright",
      "prisma",
      "stripe",
      "tailwind",
      "temporal",
    ]);
  });

  it("reads Python, PHP, Ruby and .NET manifests", async () => {
    const dir = await project({
      "requirements.txt": "Django==5.1\npsycopg2-binary\ncelery[redis]\ntorch\n",
      "composer.json": '{"require":{"laravel/framework":"^11"}}',
      Gemfile: 'source "https://rubygems.org"\ngem "rails", "~> 8.0"\n',
      "api/Api.csproj": '<PackageReference Include="Microsoft.EntityFrameworkCore" Version="9.0.0" />',
    });
    expect(await detectProjectStack(dir)).toEqual(["django", "efcore", "laravel", "ml", "postgres", "rails", "redis"]);
  });

  it("finds infrastructure from file names, including nested ones", async () => {
    const dir = await project({
      Dockerfile: "FROM node:22\n",
      "infra/main.tf": 'provider "aws" {}\n',
      "charts/api/Chart.yaml": "name: api\n",
      ".github/workflows/ci.yml": "on: push\n",
      "proto/user.proto": 'syntax = "proto3";\n',
    });
    expect(await detectProjectStack(dir)).toEqual([
      "docker",
      "github-actions",
      "grpc",
      "helm",
      "kubernetes",
      "terraform",
    ]);
  });

  it("recognises Kubernetes manifests only by their content", async () => {
    const real = await project({ "k8s/api.yaml": "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: api\n" });
    expect(await detectProjectStack(real)).toEqual(["kubernetes"]);
    await rm(real, { recursive: true, force: true });
    const notK8s = await project({ "deploy/notes.yaml": "steps:\n  - build\n" });
    expect(await detectProjectStack(notK8s)).toEqual([]);
  });

  it("ignores dependency folders and does not follow symlinked directories", async () => {
    const outside = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-stack-outside-")));
    try {
      await writeFile(path.join(outside, "Dockerfile"), "FROM x\n");
      const dir = await project({ "node_modules/pkg/Dockerfile": "FROM x\n", "vendor/x/main.tf": "" });
      await symlink(outside, path.join(dir, "linked"), process.platform === "win32" ? "junction" : "dir");
      expect(await detectProjectStack(dir)).toEqual([]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("never throws on unreadable or malformed manifests", async () => {
    const dir = await project({ "package.json": "{not json", "pyproject.toml": "" });
    expect(await detectProjectStack(dir)).toEqual([]);
    expect(await detectProjectStack(path.join(dir, "missing"))).toEqual([]);
  });
});

describe("stack-aware catalog selection", () => {
  it("every stack a catalog item lists is a language or a technology ANVIL can detect", async () => {
    const catalog = await loadHarnessCatalog();
    const unknown = catalog.items.flatMap((item) =>
      (item.languages ?? []).filter((id) => !LANGUAGES.has(id) && !STACK_IDS.has(id)).map((id) => `${item.id}: ${id}`)
    );
    expect(unknown).toEqual([]);
  });

  it("standard installs a stack skill only when its stack is detected; full installs everything", async () => {
    const catalog = await loadHarnessCatalog();
    const ids = (items: ReturnType<typeof selectCatalogItems>) => new Set(items.map((item) => item.id));
    const none = ids(selectCatalogItems(catalog, { profile: "standard", languages: [], stack: [] }));
    const withStack = ids(selectCatalogItems(catalog, { profile: "standard", languages: [], stack: ["terraform"] }));
    const full = ids(selectCatalogItems(catalog, { profile: "full" }));
    expect(none.has("terraform-changes")).toBe(false);
    expect(none.has("debugging")).toBe(true);
    expect(withStack.has("terraform-changes")).toBe(true);
    expect(withStack.has("kafka-streaming")).toBe(false);
    expect(full.has("terraform-changes")).toBe(true);
    expect(full.has("kafka-streaming")).toBe(true);
  });

  it("the install plan reports the detected stack and how many items were left out", async () => {
    const dir = await project({ "requirements.txt": "flask\n", Dockerfile: "FROM python:3.12\n" });
    const plan = await buildInstallPlan({ projectPath: dir, profile: "standard", targets: ["claude"] });
    expect(plan.stack).toEqual(["docker", "flask"]);
    expect(plan.skippedForStack).toBeGreaterThan(50);
    const skills = plan.files.map((file) => file.path).filter((file) => file.endsWith("SKILL.md"));
    expect(skills).toContain(".claude/skills/anvil-flask-apps/SKILL.md");
    expect(skills).toContain(".claude/skills/anvil-docker-best-practices/SKILL.md");
    expect(skills).not.toContain(".claude/skills/anvil-django-apps/SKILL.md");
    expect(skills).not.toContain(".claude/skills/anvil-kafka-streaming/SKILL.md");
  });
});
