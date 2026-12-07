import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "tests/agent-hooks.test.ts",
      "tests/guard-replay.test.ts",
      "tests/guard-report.test.ts",
      "tests/hook-adapters.test.ts",
      "tests/instincts.test.ts",
      "tests/jit-skill-injector.test.ts",
      "tests/mcp-workspace-path.test.ts",
      "tests/openai-compatible-provider.test.ts",
      "tests/permission-policy.test.ts",
      "tests/verified-loop.test.ts",
      "tests/workspace-browser.test.ts",
      "tests/workspace-tool-broker.test.ts",
      "tests/mutation-*.test.ts",
    ],
    testTimeout: 30000,
    hookTimeout: 30000,
    teardownTimeout: 30000,
    pool: "threads",
    maxWorkers: 1,
  },
});
