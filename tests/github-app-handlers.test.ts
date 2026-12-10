import { generateKeyPairSync, createVerify } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { LeadReceipt } from "../src/core/lead-receipt.js";
import {
  buildCheckRun,
  buildPullVerificationReceipt,
  computeRemoteDoctor,
  formatRemoteDoctor,
  formatPullLeadSection,
  gitBlobSha,
  handleGitHubEvent,
  handleIssueComment,
  handlePullRequest,
  parseAnvilCommand,
  selectShieldPaths,
} from "../src/github/app-handlers.js";
import {
  createAppJwt,
  GitHubApiError,
  GitHubClient,
  loadPrivateKey,
  type FetchLike,
  type PullFile,
  type TreeEntry,
} from "../src/github/github-client.js";
import { assessPullRequestRisk } from "../src/github/pr-risk.js";
import { analyzeRepository, renderProjectSkill } from "../src/github/repo-analysis.js";
import { buildRepoOverview, parseRepoFullName, runDashboardAction } from "../src/github/dashboard-service.js";

type Files = Record<string, string>;

class FakeClient {
  comments: string[] = [];
  pulls: Array<{ branch: string; title: string; body: string; files: Array<{ path: string; content: string }> }> = [];
  checks: Array<Record<string, unknown>> = [];
  constructor(
    public files: Files,
    public options: { permission?: string; pullFiles?: PullFile[] } = {}
  ) {}
  async getRepository() {
    return { default_branch: "main", private: false, full_name: "acme/app" };
  }
  async getTree(): Promise<{ entries: TreeEntry[]; truncated: boolean }> {
    return {
      truncated: false,
      entries: Object.entries(this.files).map(([path, content]) => ({
        path,
        type: "blob" as const,
        size: content.length,
        sha: gitBlobSha(content),
      })),
    };
  }
  async getFileText(_o: string, _r: string, path: string) {
    return this.files[path];
  }
  async listCommits() {
    return [
      "feat(api): add users",
      "fix(ui): button focus",
      "chore: bump deps",
      "feat(api): pagination",
      "test: cover auth",
      "docs: readme",
      "feat(ui): modal",
      "fix(api): 404",
      "refactor(core): split",
      "ci: cache",
    ].map((message, index) => ({ sha: String(index), message }));
  }
  async listPullFiles() {
    return this.options.pullFiles ?? [];
  }
  async getPull() {
    return { head: { sha: "head123", ref: "feature", repo: { full_name: "acme/app" } }, base: { ref: "main" } };
  }
  async getCollaboratorPermission() {
    if (!this.options.permission) throw new GitHubApiError(404, "not a collaborator");
    return this.options.permission;
  }
  async createIssueComment(_o: string, _r: string, _i: number, body: string) {
    this.comments.push(body);
    return { html_url: "https://github.com/acme/app/issues/1#c" };
  }
  async createCheckRun(_o: string, _r: string, check: Record<string, unknown>) {
    this.checks.push(check);
    return { id: 1, html_url: "https://github.com/acme/app/runs/1" };
  }
  repo(owner: string, repo: string) {
    return `/repos/${owner}/${repo}`;
  }
  async request(_method: string, path: string) {
    if (path.includes("/pulls?state=open"))
      return [
        { number: 5, title: "feat: billing", html_url: "https://github.com/acme/app/pull/5", user: { login: "dev" } },
      ];
    return [];
  }
  async openPullRequestWithFiles(options: {
    branch: string;
    title: string;
    body: string;
    files: Array<{ path: string; content: string }>;
  }) {
    this.pulls.push(options);
    return { html_url: "https://github.com/acme/app/pull/7", number: 7 };
  }
}

const REPO: Files = {
  "package.json": JSON.stringify({
    type: "module",
    packageManager: "pnpm@9.0.0",
    scripts: { typecheck: "tsc --noEmit", test: "vitest run", build: "tsc" },
    dependencies: { react: "^19.0.0", zod: "^4.0.0" },
    devDependencies: { vitest: "^3.0.0" },
  }),
  "pnpm-lock.yaml": "lockfileVersion: 9",
  "tsconfig.json": '{ "compilerOptions": { "strict": true } }',
  "src/index.ts": "export {};",
  "src/users.ts": "export {};",
  "tests/users.test.ts": "import 'vitest';",
  "AGENTS.md": "# Team rules\n\nAlways use pnpm.\n",
  ".github/workflows/ci.yml": "on: push\npermissions:\n  contents: read\njobs: {}\n",
};

const comment = (body: string, extra: Record<string, unknown> = {}) => ({
  action: "created",
  comment: { body, user: { login: "dev", type: "User" }, author_association: "OWNER" },
  issue: { number: 1 },
  repository: { name: "app", owner: { login: "acme" } },
  sender: { type: "User", login: "dev" },
  ...extra,
});

const context = (client: FakeClient) => ({ client: client as unknown as GitHubClient, anvilVersion: "2.0.0-test" });

describe("GitHub App commands", () => {
  it.each(["check_run", "installation", "repository_dispatch"])(
    "ignores unsupported webhook event %s",
    async (event) => {
      const result = await handleGitHubEvent(context(new FakeClient({ ...REPO })), event, {});
      expect(result).toEqual({ handled: false, action: "ignored", detail: event });
    }
  );
  it("parses /anvil commands and ignores non-anvil commands", () => {
    expect(parseAnvilCommand("/anvil analyze --targets claude,cursor --profile minimal")).toMatchObject({
      command: "analyze",
    });
    expect(parseAnvilCommand("/anvil analyze --targets claude,cursor")?.options.get("target")).toBe("claude,cursor");
    expect(parseAnvilCommand("thanks!\n/anvil audit")).toBeUndefined();
    expect(parseAnvilCommand("/anvil launch-rockets")?.flags.has("unknown")).toBe(true);
  });

  it("ignores non-created, non-command, and incomplete issue comments plus unsupported pull actions", async () => {
    const ctx = context(new FakeClient({ ...REPO }));
    expect(await handleIssueComment(ctx, { action: "edited" })).toMatchObject({
      handled: false,
      detail: "not a new comment",
    });
    expect(await handleIssueComment(ctx, comment("thanks"))).toMatchObject({
      handled: false,
      detail: "no /anvil command",
    });
    expect(
      await handleIssueComment(ctx, {
        action: "created",
        comment: { body: "/anvil help", author_association: "OWNER" },
      })
    ).toMatchObject({ handled: false, detail: "incomplete payload" });
    expect(await handlePullRequest(ctx, { action: "closed" })).toMatchObject({ handled: false, action: "ignored" });
    expect(
      await handlePullRequest(ctx, {
        action: "opened",
        pull_request: { number: 1 },
        repository: { name: "app", owner: { login: "acme" } },
      })
    ).toMatchObject({ handled: false, detail: "incomplete payload" });
  });

  it("serves help, unknown command help, and the issue-only risk response", async () => {
    const client = new FakeClient({ ...REPO });
    expect((await handleIssueComment(context(client), comment("/anvil help"))).action).toBe("help");
    expect(client.comments.at(-1)).toContain("**ANVIL commands**");
    await handleIssueComment(context(client), comment("/anvil launch-rockets"));
    expect(client.comments.at(-1)).toContain("Unknown ANVIL command.");
    expect(await handleIssueComment(context(client), comment("/anvil risk"))).toMatchObject({
      action: "risk",
      detail: "not a pull request",
    });
  });

  it("runs PR risk analysis and creates a sticky comment when none exists", async () => {
    const client = new FakeClient(
      { ...REPO },
      { pullFiles: [{ filename: "src/auth.ts", status: "modified", additions: 40, deletions: 0 }] }
    ) as FakeClient & {
      listIssueComments: () => Promise<Array<{ id: number; body: string }>>;
      updateIssueComment: () => Promise<{ html_url: string }>;
    };
    client.listIssueComments = async () => [];
    client.updateIssueComment = async () => {
      throw new Error("should not update when no ANVIL marker exists");
    };
    const risk = await handleIssueComment(
      context(client),
      comment("/anvil risk", { issue: { number: 4, pull_request: {} } })
    );
    expect(risk.action).toBe("risk");
    expect(risk.detail).toMatch(/\d+/);
    expect(client.comments.at(-1)).toContain("Change risk");
  });

  it("keeps a verification comment and fails when GitHub cannot create the check run", async () => {
    const client = new FakeClient({ ...REPO }, { pullFiles: [] }) as FakeClient & {
      createCheckRun: () => Promise<never>;
    };
    client.createCheckRun = async () => {
      throw new Error("check service down");
    };
    await expect(
      handlePullRequest(context(client), {
        action: "opened",
        pull_request: { number: 8, head: { sha: "head123" } },
        repository: { name: "app", owner: { login: "acme" } },
      })
    ).rejects.toThrow("check service down");
    expect(client.comments).toHaveLength(1);
    expect(client.comments[0]).toContain("<!-- anvil-pr-verification -->");
  });

  it("/anvil analyze opens a setup PR that preserves existing files", async () => {
    const client = new FakeClient({ ...REPO });
    const result = await handleIssueComment(context(client), comment("/anvil analyze"));
    expect(result.action).toBe("analyze");
    expect(client.pulls).toHaveLength(1);
    const pull = client.pulls[0]!;
    expect(pull.branch).toBe("anvil/setup");
    const paths = pull.files.map((file) => file.path);
    expect(paths).toContain(".claude/agents/anvil-planner.md");
    expect(paths).toContain(".cursor/rules/anvil-typescript-typescript-style.mdc");
    expect(paths).toContain(".claude/skills/anvil-project/SKILL.md");
    expect(paths).toContain(".anvil/install-state.json");
    const agents = pull.files.find((file) => file.path === "AGENTS.md")!.content;
    expect(agents.startsWith("# Team rules\n\nAlways use pnpm.")).toBe(true);
    expect(agents).toContain("anvil:begin");
    const skill = pull.files.find((file) => file.path === ".claude/skills/anvil-project/SKILL.md")!.content;
    expect(skill).toContain("pnpm typecheck");
    expect(skill).toContain("Conventional Commits");
    expect(pull.body).toContain("ANVIL Shield");
    expect(client.comments.at(-1)).toContain("https://github.com/acme/app/pull/7");
  });

  it("is idempotent once the setup PR is merged", async () => {
    const first = new FakeClient({ ...REPO });
    await handleIssueComment(context(first), comment("/anvil analyze"));
    const merged: Files = { ...REPO };
    for (const file of first.pulls[0]!.files) merged[file.path] = file.content;
    const second = new FakeClient(merged);
    const result = await handleIssueComment(context(second), comment("/anvil repair"));
    expect(second.pulls.map((pull) => pull.files.map((file) => file.path))).toEqual([]);
    expect(result.detail).toBe("up to date");
    expect(second.pulls).toHaveLength(0);
  });

  it("checks installed files against the catalog and reports missing and edited files", async () => {
    const absent = await computeRemoteDoctor(context(new FakeClient({ ...REPO })), "acme", "app");
    expect(absent).toMatchObject({ installed: false, healthy: false });
    expect(formatRemoteDoctor(absent, "2.0")).toContain("not installed");
    const installer = new FakeClient({ ...REPO });
    await handleIssueComment(context(installer), comment("/anvil analyze"));
    const installedFiles: Files = { ...REPO };
    for (const file of installer.pulls[0]!.files) installedFiles[file.path] = file.content;
    const healthy = await computeRemoteDoctor(context(new FakeClient(installedFiles)), "acme", "app");
    expect(healthy).toMatchObject({ installed: true, healthy: true, missing: [], outdated: [], added: [] });
    expect(formatRemoteDoctor(healthy, "2.1")).toContain("Everything matches the current catalog.");
    delete installedFiles[".claude/agents/anvil-planner.md"];
    const drifted = await computeRemoteDoctor(context(new FakeClient(installedFiles)), "acme", "app");
    expect(drifted.healthy).toBe(false);
    expect(drifted.missing.length).toBeGreaterThan(0);
    expect(formatRemoteDoctor(drifted, "2.1")).toContain("needs attention");
  });

  it("rejects commands from users without write access and ignores bots", async () => {
    const client = new FakeClient({ ...REPO });
    const rejected = await handleIssueComment(
      context(client),
      comment("/anvil analyze", {
        comment: { body: "/anvil analyze", user: { login: "drive-by", type: "User" }, author_association: "NONE" },
      })
    );
    expect(rejected.action).toBe("rejected");
    expect(client.pulls).toHaveLength(0);
    const bot = await handleIssueComment(
      context(client),
      comment("/anvil analyze", { sender: { type: "Bot", login: "anvil[bot]" } })
    );
    expect(bot.handled).toBe(false);
  });

  it("/anvil audit comments a Shield report and /anvil doctor explains a missing install", async () => {
    const client = new FakeClient({
      ...REPO,
      ".mcp.json": JSON.stringify({ mcpServers: { x: { url: "http://remote.example/mcp" } } }),
    });
    await handleIssueComment(context(client), comment("/anvil audit"));
    expect(client.comments.at(-1)).toContain("SHIELD-MCP-001");
    await handleIssueComment(context(client), comment("/anvil doctor"));
    expect(client.comments.at(-1)).toContain("not installed");
  });

  it("creates a failing check run and sticky PR verification comment when a PR introduces risky agent configuration", async () => {
    const client = new FakeClient(
      {
        ...REPO,
        ".claude/settings.json": JSON.stringify({
          permissions: { defaultMode: "bypassPermissions", deny: ["Read(./.env)"] },
        }),
      },
      {
        pullFiles: [
          { filename: ".claude/settings.json", status: "added", additions: 3, deletions: 0, changes: 3 },
          { filename: "src/users.ts", status: "modified", additions: 40, deletions: 2, changes: 42 },
        ],
      }
    );
    const result = await handlePullRequest(context(client), {
      action: "opened",
      pull_request: { number: 3, head: { sha: "head123" } },
      repository: { name: "app", owner: { login: "acme" } },
    });
    expect(result.action).toBe("check-run");
    const check = client.checks[0]!;
    expect(check.conclusion).toBe("failure");
    const output = check.output as { annotations: Array<{ path: string }>; summary: string };
    expect(output.annotations[0]?.path).toBe(".claude/settings.json");
    expect(output.summary).toContain("Change risk");
    expect(client.comments).toHaveLength(1);
    expect(client.comments[0]).toContain("<!-- anvil-pr-verification -->");
    expect(client.comments[0]).toContain("Receipt Digest");
    expect(result.verification).toMatchObject({
      shieldScore: expect.any(Number),
      conclusion: "failure",
      prNumber: 3,
      headSha: "head123",
    });
  });

  it("updates an existing sticky PR comment on synchronize and falls back cleanly when Checks permission returns 403", async () => {
    const existing = [
      { id: 91, body: "unrelated comment" },
      { id: 92, body: "<!-- anvil-pr-verification -->\nold receipt" },
    ];
    const updatedBodies: Array<{ id: number; body: string }> = [];
    const client = new FakeClient(
      { ...REPO },
      {
        pullFiles: [{ filename: "tests/users.test.ts", status: "removed", additions: 0, deletions: 20, changes: 20 }],
      }
    ) as FakeClient & {
      listIssueComments?: () => Promise<typeof existing>;
      updateIssueComment?: (_o: string, _r: string, id: number, body: string) => Promise<{ html_url: string }>;
    };
    client.listIssueComments = async () => existing;
    client.updateIssueComment = async (_o, _r, id, body) => {
      updatedBodies.push({ id, body });
      return { html_url: "https://github.com/acme/app/pull/4#issuecomment-92" };
    };
    client.createCheckRun = async () => {
      throw new GitHubApiError(403, "Resource not accessible by integration");
    };

    const result = await handlePullRequest(context(client), {
      action: "synchronize",
      pull_request: { number: 4, head: { sha: "abc987654321" } },
      repository: { name: "app", owner: { login: "acme" } },
    });
    expect(result.handled).toBe(true);
    expect(result.action).toBe("pr-comment");
    expect(result.url).toBe("https://github.com/acme/app/pull/4#issuecomment-92");
    expect(updatedBodies).toHaveLength(1);
    expect(updatedBodies[0]?.id).toBe(92);
    expect(updatedBodies[0]?.body).toContain("Test files deleted in this PR");
    expect(client.comments).toHaveLength(0);
  });

  it("renders ANVIL Lead (recorded) in the PR comment when .anvil/lead-receipt.json matches the PR head SHA", async () => {
    const receipt: LeadReceipt = {
      schema: "anvil-lead-receipt/v1",
      goal: "Math helpers",
      plan: ".anvil/plan.md",
      planHash: "a".repeat(64),
      planUnchanged: true,
      head: "leadhead1234567",
      generatedAt: "2026-12-02T00:00:00Z",
      done: 1,
      total: 1,
      complete: true,
      ok: true,
      tasks: [
        {
          id: "mul",
          title: "Add multiplication",
          status: "done",
          attempts: 1,
          failedAttempts: [],
          verification: "matches",
        },
      ],
    };
    const client = new FakeClient(
      { ...REPO, ".anvil/lead-receipt.json": JSON.stringify(receipt) },
      { pullFiles: [{ filename: "src/math.mjs", status: "modified", additions: 1, deletions: 0, changes: 1 }] }
    );
    await handlePullRequest(context(client), {
      action: "opened",
      pull_request: { number: 8, head: { sha: "leadhead1234567" } },
      repository: { name: "app", owner: { login: "acme" } },
    });
    expect(client.comments).toHaveLength(1);
    const body = client.comments[0]!;
    expect(body).toContain(
      "<details><summary>ANVIL Lead (recorded): 1/1 tasks done · 1 re-hashed from git and matching</summary>"
    );
    expect(body).toContain("| Task | Status | Attempts | Proof |");
    expect(body).toContain("| `mul` Add multiplication | ✓ done | 1 | ✓ matches git |");
    expect(body).toContain("Receipt generated at this commit.");
    expect(body).toContain("anvil lead receipt --check");
    expect(body).toContain("</details>");
    expect(body.trimEnd().endsWith("</sub>")).toBe(true);
  });

  it("warns in the PR comment when .anvil/lead-receipt.json was generated for an older commit", async () => {
    const receipt: LeadReceipt = {
      schema: "anvil-lead-receipt/v1",
      goal: "Math helpers",
      plan: ".anvil/plan.md",
      planHash: "b".repeat(64),
      planUnchanged: true,
      head: "oldsha123456789",
      generatedAt: "2026-12-02T00:00:00Z",
      done: 1,
      total: 1,
      complete: true,
      ok: true,
      tasks: [
        {
          id: "mul",
          title: "Add multiplication",
          status: "done",
          attempts: 1,
          failedAttempts: [],
          verification: "matches",
        },
      ],
    };
    const client = new FakeClient(
      { ...REPO, ".anvil/lead-receipt.json": JSON.stringify(receipt) },
      { pullFiles: [{ filename: "src/math.mjs", status: "modified", additions: 1, deletions: 0, changes: 1 }] }
    );
    await handlePullRequest(context(client), {
      action: "opened",
      pull_request: { number: 9, head: { sha: "newhead89012345" } },
      repository: { name: "app", owner: { login: "acme" } },
    });
    expect(client.comments).toHaveLength(1);
    const body = client.comments[0]!;
    expect(body).toContain(
      "⚠ This receipt was generated at oldsha1, not at the PR head newhead; run `anvil lead receipt --out .anvil/lead-receipt.json --json` again and commit it."
    );
    expect(body).not.toContain("Receipt generated at this commit.");
  });

  it("leaves the PR comment unchanged when .anvil/lead-receipt.json is invalid JSON", async () => {
    const baselineClient = new FakeClient(
      { ...REPO },
      { pullFiles: [{ filename: "src/users.ts", status: "modified", additions: 5, deletions: 0, changes: 5 }] }
    );
    const brokenClient = new FakeClient(
      { ...REPO, ".anvil/lead-receipt.json": "{not valid json" },
      { pullFiles: [{ filename: "src/users.ts", status: "modified", additions: 5, deletions: 0, changes: 5 }] }
    );
    const payload = {
      action: "opened",
      pull_request: { number: 10, head: { sha: "badjson123456" } },
      repository: { name: "app", owner: { login: "acme" } },
    };
    await handlePullRequest(context(baselineClient), payload);
    await handlePullRequest(context(brokenClient), payload);
    expect(brokenClient.comments).toHaveLength(1);
    expect(brokenClient.comments[0]).not.toContain("ANVIL Lead");
    expect(brokenClient.comments[0]).toBe(baselineClient.comments[0]);
  });

  it("leaves the PR comment unchanged when a receipt task has missing or unsafe fields", async () => {
    const pullFiles = [{ filename: "src/users.ts", status: "modified", additions: 5, deletions: 0, changes: 5 }];
    const base = { schema: "anvil-lead-receipt/v1", done: 1, total: 1, head: "badtask123456" };
    const baselineClient = new FakeClient({ ...REPO }, { pullFiles });
    const missingTitle = new FakeClient(
      {
        ...REPO,
        ".anvil/lead-receipt.json": JSON.stringify({ ...base, tasks: [{ id: "a", status: "done", attempts: 1 }] }),
      },
      { pullFiles }
    );
    const unsafeId = new FakeClient(
      {
        ...REPO,
        ".anvil/lead-receipt.json": JSON.stringify({
          ...base,
          tasks: [{ id: "x`</details><img src=x>", title: "t", status: "done", attempts: 1 }],
        }),
      },
      { pullFiles }
    );
    const payload = {
      action: "opened",
      pull_request: { number: 12, head: { sha: "badtask123456" } },
      repository: { name: "app", owner: { login: "acme" } },
    };
    await handlePullRequest(context(baselineClient), payload);
    await handlePullRequest(context(missingTitle), payload);
    await handlePullRequest(context(unsafeId), payload);
    expect(missingTitle.comments[0]).toBe(baselineClient.comments[0]);
    expect(unsafeId.comments[0]).toBe(baselineClient.comments[0]);
  });

  it("leaves the PR comment unchanged when .anvil/lead-receipt.json is missing", async () => {
    const client = new FakeClient(
      { ...REPO },
      { pullFiles: [{ filename: "src/users.ts", status: "modified", additions: 5, deletions: 0, changes: 5 }] }
    );
    await handlePullRequest(context(client), {
      action: "opened",
      pull_request: { number: 11, head: { sha: "nolead123456" } },
      repository: { name: "app", owner: { login: "acme" } },
    });
    expect(client.comments).toHaveLength(1);
    expect(client.comments[0]).not.toContain("ANVIL Lead");
  });
});

describe("GitHub building blocks", () => {
  it("signs App JWTs that verify with the public key", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
    const jwt = createAppJwt(42, pem.replace(/\n/g, "\\n"), new Date("2026-11-22T00:00:00Z"));
    const [header, payload, signature] = jwt.split(".");
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${payload}`);
    expect(verifier.verify(publicKey, Buffer.from(signature!.replace(/-/g, "+").replace(/_/g, "/"), "base64"))).toBe(
      true
    );
    expect(JSON.parse(Buffer.from(payload!, "base64").toString()).iss).toBe("42");
  });

  it("reads private keys pasted into environment variables in common broken formats", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pkcs1 = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
    const pkcs8 = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const variants = [
      pkcs1,
      pkcs8,
      pkcs1.replace(/\n/g, "\\n"),
      `"${pkcs1.replace(/\n/g, "\\n")}"`,
      pkcs1.replace(/\n/g, " "),
      pkcs1.replace(/\n/g, "\r\n"),
      Buffer.from(pkcs1).toString("base64"),
      `  ${pkcs8}  `,
    ];
    for (const variant of variants) {
      const jwt = createAppJwt(7, variant);
      const [header, payload, signature] = jwt.split(".");
      const verifier = createVerify("RSA-SHA256");
      verifier.update(`${header}.${payload}`);
      expect(verifier.verify(publicKey, Buffer.from(signature!.replace(/-/g, "+").replace(/_/g, "/"), "base64"))).toBe(
        true
      );
    }
    expect(() => loadPrivateKey("not a key")).toThrow(/GITHUB_APP_PRIVATE_KEY could not be read/);
  });

  it("mints repository-scoped installation tokens and opens PRs through the git data API", async () => {
    const calls: Array<{ method: string; url: string; body?: unknown; auth?: string }> = [];
    const responses: Record<string, unknown> = {
      "POST /app/installations/9/access_tokens": { token: "inst-token" },
      "GET /repos/acme/app/git/ref/heads/main": { object: { sha: "base-sha" } },
      "GET /repos/acme/app/git/commits/base-sha": { tree: { sha: "base-tree" } },
      "POST /repos/acme/app/git/trees": { sha: "new-tree" },
      "POST /repos/acme/app/git/commits": { sha: "new-commit" },
      "POST /repos/acme/app/git/refs": { ref: "refs/heads/anvil/setup" },
      "POST /repos/acme/app/pulls": { html_url: "https://github.com/acme/app/pull/1", number: 1 },
    };
    const fetchImpl: FetchLike = async (url, init) => {
      const key = `${init?.method} ${url.replace("https://api.github.com", "").split("?")[0]}`;
      calls.push({
        method: init?.method ?? "GET",
        url,
        ...(init?.body ? { body: JSON.parse(init.body) } : {}),
        ...(init?.headers?.Authorization ? { auth: init.headers.Authorization } : {}),
      });
      const body = responses[key];
      return {
        ok: body !== undefined,
        status: body !== undefined ? 200 : 404,
        json: async () => body ?? { message: "Not Found" },
        text: async () => "",
      };
    };
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const client = await GitHubClient.forInstallation({
      appId: 1,
      privateKey: privateKey.export({ type: "pkcs1", format: "pem" }).toString(),
      installationId: 9,
      repositories: ["app"],
      fetchImpl,
    });
    expect(calls[0]?.auth).toMatch(/^Bearer /);
    expect(calls[0]?.body).toEqual({ repositories: ["app"] });
    const pull = await client.openPullRequestWithFiles({
      owner: "acme",
      repo: "app",
      baseBranch: "main",
      branch: "anvil/setup",
      title: "t",
      body: "b",
      message: "m",
      files: [{ path: "a.md", content: "hello" }],
    });
    expect(pull.number).toBe(1);
    const tree = calls.find((call) => call.url.endsWith("/git/trees"))?.body as {
      base_tree: string;
      tree: Array<{ content: string }>;
    };
    expect(tree.base_tree).toBe("base-tree");
    expect(tree.tree[0]?.content).toBe("hello");
    expect(calls.slice(1).every((call) => call.auth === "token inst-token")).toBe(true);
  });

  it("selects only agent-configuration files for remote Shield scans", () => {
    const entries: TreeEntry[] = [
      "src/a.ts",
      "AGENTS.md",
      ".mcp.json",
      ".claude/agents/x.md",
      ".github/workflows/ci.yml",
      "node_modules/x/AGENTS.md",
      "docs/guide.md",
    ].map((path) => ({ path, type: "blob", size: 10, sha: "x" }));
    expect(selectShieldPaths(entries)).toEqual([
      ".claude/agents/x.md",
      ".github/workflows/ci.yml",
      ".mcp.json",
      "AGENTS.md",
    ]);
  });

  it("scores pull request risk with explanations", () => {
    const low = assessPullRequestRisk([
      { filename: "src/a.ts", status: "modified", additions: 5, deletions: 1 },
      { filename: "tests/a.test.ts", status: "modified", additions: 5, deletions: 0 },
    ]);
    expect(low.level).toBe("low");
    const high = assessPullRequestRisk([
      { filename: ".github/workflows/deploy.yml", status: "modified", additions: 10, deletions: 2 },
      { filename: "src/auth/session.ts", status: "modified", additions: 120, deletions: 30 },
      { filename: "db/migrations/0042_users.sql", status: "added", additions: 20, deletions: 0 },
    ]);
    expect(["high", "critical"]).toContain(high.level);
    expect(high.reasons.map((r) => r.reason).join(" ")).toMatch(/CI\/CD/);
    expect(high.reasons.some((r) => /without any test changes/.test(r.reason))).toBe(true);
    expect(high.suggestedReviewers).toContain("security-reviewer");
  });

  it("profiles a repository and renders a project skill", () => {
    const profile = analyzeRepository({
      name: "acme/app",
      files: Object.keys(REPO),
      manifests: { "package.json": REPO["package.json"]!, "tsconfig.json": REPO["tsconfig.json"]! },
      commits: [
        "feat(api): x",
        "fix(api): y",
        "feat(ui): z",
        "docs: a",
        "chore: b",
        "feat(api): c",
        "test: d",
        "fix(ui): e",
        "ci: f",
        "feat(core): g",
      ],
    });
    expect(profile.packageManager).toBe("pnpm");
    expect(profile.testFramework).toBe("Vitest");
    expect(profile.frameworks).toEqual(expect.arrayContaining(["React", "Zod"]));
    expect(profile.verifyCommands).toEqual(["pnpm typecheck", "pnpm test", "pnpm build"]);
    expect(profile.commitConvention.conventional).toBe(100);
    expect(profile.commitConvention.topScopes[0]).toBe("api");
    expect(renderProjectSkill(profile)).toMatch(/^---\nname: anvil-project\n/);
  });

  it("builds a passing check run when nothing risky changed", () => {
    const shield = {
      schemaVersion: 1 as const,
      tool: "anvil-shield" as const,
      generatedAt: "",
      filesScanned: 1,
      score: 100,
      grade: "A" as const,
      summary: { critical: 0, high: 0, medium: 0, low: 0 },
      byCategory: {},
      findings: [],
      caveats: [],
    };
    const check = buildCheckRun(
      "sha",
      shield,
      assessPullRequestRisk([{ filename: "README.md", status: "modified", additions: 2, deletions: 1 }]),
      new Set(["README.md"])
    );
    expect(check.conclusion).toBe("success");
  });

  it("formats lead receipt status, proof and head-match variants", () => {
    const receipt: LeadReceipt = {
      schema: "anvil-lead-receipt/v1",
      goal: "Ship",
      plan: "plan",
      planHash: "hash",
      planUnchanged: true,
      head: "abcdef123456",
      generatedAt: "now",
      done: 1,
      total: 4,
      complete: false,
      ok: false,
      tasks: [
        { id: "done", title: "Done | task", status: "done", attempts: 1, failedAttempts: [], verification: "matches" },
        { id: "failing", title: "Fail", status: "failing", attempts: 2, failedAttempts: [], verification: "mismatch" },
        {
          id: "running",
          title: "Run",
          status: "running",
          attempts: 1,
          failedAttempts: [],
          verification: "uncommitted",
        },
        {
          id: "pending",
          title: "Pending",
          status: "pending",
          attempts: 0,
          failedAttempts: [],
          verification: "missing-commit",
        },
        { id: "unknown-proof", title: "No proof", status: "done", attempts: 1, failedAttempts: [] },
      ],
    };
    expect(formatPullLeadSection(receipt)).toContain("Done \\| task");
    expect(formatPullLeadSection(receipt, receipt.head)).toContain("Receipt generated at this commit.");
    expect(formatPullLeadSection(receipt, "different-head")).toContain("not at the PR head");
  });

  it("selects pass, neutral and failure conclusions and classifies annotations", () => {
    const risk = assessPullRequestRisk([{ filename: "README.md", status: "modified", additions: 1, deletions: 0 }]);
    const shield = {
      schemaVersion: 1 as const,
      tool: "anvil-shield" as const,
      generatedAt: "",
      filesScanned: 2,
      score: 80,
      grade: "B" as const,
      summary: { critical: 1, high: 1, medium: 1, low: 1 },
      byCategory: {},
      caveats: [],
      findings: [
        {
          ruleId: "C",
          severity: "critical" as const,
          category: "permissions" as const,
          title: "Critical",
          file: "settings.json",
          line: 0,
          detail: "detail",
          recommendation: "fix",
          fixable: false,
        },
        {
          ruleId: "M",
          severity: "medium" as const,
          category: "permissions" as const,
          title: "Medium",
          file: "README.md",
          line: 2,
          detail: "detail",
          recommendation: "fix",
          fixable: true,
        },
        {
          ruleId: "L",
          severity: "low" as const,
          category: "permissions" as const,
          title: "Low",
          file: "other.json",
          line: 3,
          detail: "detail",
          recommendation: "fix",
          fixable: false,
        },
      ],
    };
    const failed = buildCheckRun("head", shield, risk, new Set(["settings.json", "README.md"]));
    expect(failed.conclusion).toBe("failure");
    const annotations = (
      failed.output as { annotations: Array<{ path: string; annotation_level: string; start_line: number }> }
    ).annotations;
    expect(annotations.map((item) => item.annotation_level)).toEqual(["failure", "warning", "notice"]);
    expect(annotations[0]?.start_line).toBe(1);
    const changed = new Set(["README.md"]);
    expect(buildPullVerificationReceipt("head", shield, risk, changed, "test").conclusion).toBe("neutral");
    expect(buildPullVerificationReceipt("head", { ...shield, findings: [] }, risk, new Set(), "test").conclusion).toBe(
      "success"
    );
  });
});

describe("hosted dashboard service", () => {
  it("builds a repository overview with profile, setup, Shield and PR risk", async () => {
    const client = new FakeClient(
      { ...REPO, ".mcp.json": JSON.stringify({ mcpServers: { x: { url: "http://remote.example/mcp" } } }) },
      {
        pullFiles: [
          { filename: "src/billing/charge.ts", status: "modified", additions: 80, deletions: 5, changes: 85 },
        ],
      }
    );
    const overview = await buildRepoOverview(context(client), "acme", "app", [
      { at: "2026-11-22T00:00:00Z", event: "issue_comment", action: "audit" },
    ]);
    expect(overview.repository.defaultBranch).toBe("main");
    expect(overview.profile.packageManager).toBe("pnpm");
    expect(overview.setup.installed).toBe(false);
    expect(overview.shield.findings.some((item) => item.ruleId === "SHIELD-MCP-001")).toBe(true);
    expect(overview.pulls[0]?.risk.reasons.some((reason) => /billing/i.test(reason.reason))).toBe(true);
    expect(overview.history).toHaveLength(1);
  });

  it("only lets writers open setup pull requests from the dashboard", async () => {
    const reader = new FakeClient({ ...REPO }, { permission: "read" });
    await expect(runDashboardAction(context(reader), "acme", "app", "analyze", "viewer")).rejects.toThrow(
      /write access/
    );
    const writer = new FakeClient({ ...REPO }, { permission: "write" });
    const result = await runDashboardAction(context(writer), "acme", "app", "analyze", "dev");
    expect(result.url).toBe("https://github.com/acme/app/pull/7");
  });

  it("validates repository names", () => {
    expect(parseRepoFullName("acme/app")).toEqual({ owner: "acme", repo: "app" });
    for (const bad of ["acme", "acme/../x", "../x/y", "acme/app/extra", "a b/c", 42])
      expect(parseRepoFullName(bad)).toBeUndefined();
  });
});
