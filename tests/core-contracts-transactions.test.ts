import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyDurableFileTransaction,
  applyFileTransaction,
  assertRelativeSafe,
  extractManagedBlock,
  readIfExists,
  recoverFileTransaction,
  resolveInside,
  withBlock,
  withoutBlock,
} from "../src/core/harness-installer/transactions.js";
import { TRANSACTION_JOURNAL_PATH } from "../src/core/harness-installer/types.js";

const roots: string[] = [];
async function tempRoot(): Promise<string> {
  // Canonical path: ANVIL realpaths the project root (macOS /var -> /private/var, Windows short names).
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-contract-txn-")));
  roots.push(root);
  return root;
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe("installer transaction contract", () => {
  it.each(["", "../outside", "a/../b", "/absolute", "C:\\outside", "a//b", "a\\..\\b"])(
    "rejects unsafe relative path %s",
    (file) => {
      expect(() => assertRelativeSafe(file)).toThrow(/unsafe install path/);
    }
  );
  it("resolves safe paths inside a root and refuses files in parent position", async () => {
    const root = await tempRoot();
    expect(await resolveInside(root, path.join("nested", "file.txt"))).toBe(path.join(root, "nested", "file.txt"));
    await writeFile(path.join(root, "plain"), "not a directory");
    await expect(resolveInside(root, path.posix.join("plain", "child"))).rejects.toThrow(/non-directory/);
    expect(await readIfExists(path.join(root, "absent"))).toBeUndefined();
  });
  it("rolls back already-written files after a later write fails and preserves unrelated user files", async () => {
    const root = await tempRoot();
    const first = path.join(root, "first.txt");
    const blocker = path.join(root, "blocker");
    await writeFile(first, "original");
    await writeFile(blocker, "user-owned");
    await expect(
      applyFileTransaction([
        { path: first, content: "changed" },
        { path: path.join(blocker, "child"), content: "nope" },
      ])
    ).rejects.toThrow(/All applied changes were rolled back/);
    expect(await readFile(first, "utf8")).toBe("original");
    expect(await readFile(blocker, "utf8")).toBe("user-owned");
  });
  it("rejects a corrupted journal without changing files, and restores partial state idempotently", async () => {
    const root = await tempRoot();
    const target = path.join(root, "managed.txt");
    const userFile = path.join(root, "user.txt");
    await writeFile(target, "partial");
    await writeFile(userFile, "untouched");
    const journal = path.join(root, TRANSACTION_JOURNAL_PATH);
    await mkdir(path.dirname(journal), { recursive: true });
    await writeFile(journal, "{broken");
    await expect(recoverFileTransaction(root)).rejects.toThrow(/journal is invalid/);
    expect(await readFile(target, "utf8")).toBe("partial");
    await writeFile(
      journal,
      JSON.stringify({
        schemaVersion: 1,
        snapshots: [{ path: "managed.txt", contentBase64: Buffer.from("before").toString("base64") }],
      })
    );
    expect(await recoverFileTransaction(root)).toBe(true);
    expect(await readFile(target, "utf8")).toBe("before");
    expect(await readFile(userFile, "utf8")).toBe("untouched");
    expect(await recoverFileTransaction(root)).toBe(false);
  });
  it("can apply the same durable transaction repeatedly and cleans its journal", async () => {
    const root = await tempRoot();
    const target = path.join(root, "managed.txt");
    await writeFile(target, "user pre-existing");
    await applyDurableFileTransaction(root, [{ path: target, content: "managed" }]);
    await applyDurableFileTransaction(root, [{ path: target, content: "managed" }]);
    expect(await readFile(target, "utf8")).toBe("managed");
    expect(await readIfExists(path.join(root, TRANSACTION_JOURNAL_PATH))).toBeUndefined();
  });
  it("extracts, replaces and removes managed blocks while preserving surrounding user text", () => {
    const composed = withBlock("user header\n", "managed");
    expect(extractManagedBlock(composed)?.block).toBe("managed");
    expect(withBlock(composed, "new managed")).toContain("new managed");
    expect(withoutBlock(composed)).toBe("user header\n");
    expect(extractManagedBlock("plain user file")).toBeUndefined();
  });
});
