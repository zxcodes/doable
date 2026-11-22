import { beforeEach, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";

import { z } from "zod";

// The owner's `connection:<kind>` rows, as DynamoDB would hold them: only what the web wrote.
const rows = new Map<string, string>();
void mock.module("./store.server", () => ({
  readConnectionSecret: async (owner: string, kind: string) => rows.get(`${owner}/${kind}`) ?? null,
  writeConnectionSecret: async (owner: string, kind: string, ciphertext: string) => {
    rows.set(`${owner}/${kind}`, ciphertext);
  },
}));
process.env.BETTER_AUTH_SECRET ??= "test-secret-".repeat(4);

const { markCodexRejected } = await import("./codex-connection.server");
const { loadConnectionSecret, saveConnectionSecret } = await import("./connection-secret.server");

const fingerprint = (value: string) => createHash("sha256").update(value).digest("hex");
const credential = (accessToken: string) => ({
  kind: "codex-subscription",
  accessToken,
  refreshToken: "synthetic-refresh",
  idToken: "synthetic-id",
  accountId: "account",
  expiresAt: new Date(Date.now() + 5 * 3600_000).toISOString(),
});
const stored = async (owner: string) =>
  z
    .object({ expiresAt: z.iso.datetime() })
    .parse(JSON.parse((await loadConnectionSecret(owner, "codex")) ?? "null"));

beforeEach(() => rows.clear());

test("a refused ChatGPT token counts as expired only when it is the owner's stored one", async () => {
  await saveConnectionSecret("owner", "codex", JSON.stringify(credential("access-1")));
  await saveConnectionSecret("other", "codex", JSON.stringify(credential("access-2")));
  // Another token (one refreshed since, or another owner's) leaves the credential as it is.
  expect(await markCodexRejected("owner", { fingerprint: fingerprint("access-2") })).toBe(false);
  expect(Date.parse((await stored("owner")).expiresAt)).toBeGreaterThan(Date.now());
  // The refused one makes the next Codex send refresh it before use.
  expect(await markCodexRejected("owner", { fingerprint: fingerprint("access-1") })).toBe(true);
  expect(Date.parse((await stored("owner")).expiresAt)).toBe(0);
  expect(Date.parse((await stored("other")).expiresAt)).toBeGreaterThan(Date.now());
  // Each status poll repeats the refusal; it is weighed once.
  expect(await markCodexRejected("owner", { fingerprint: fingerprint("access-1") })).toBe(false);
});
