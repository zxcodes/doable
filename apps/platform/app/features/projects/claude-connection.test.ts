import { beforeEach, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";

// The owner's `connection:<kind>` rows, as DynamoDB would hold them: only what the web wrote.
const rows = new Map<string, string>();
void mock.module("./store.server", () => ({
  readConnectionSecret: async (owner: string, kind: string) => rows.get(`${owner}/${kind}`) ?? null,
  writeConnectionSecret: async (owner: string, kind: string, ciphertext: string) => {
    rows.set(`${owner}/${kind}`, ciphertext);
  },
}));
process.env.BETTER_AUTH_SECRET ??= "test-secret-".repeat(4);

const {
  claudeConnectionStatus,
  ClaudeRejectedError,
  markClaudeRejected,
  readClaudeAccess,
  readClaudeToken,
  removeClaudeToken,
  saveClaudeToken,
} = await import("./claude-connection.server");
const { claudeSetupTokenProblem } = await import("../connections/claude-connection");

const token = `sk-ant-oat01-${"T".repeat(80)}`;
const fingerprint = (value: string) => createHash("sha256").update(value).digest("hex");
const now = () => new Date().toISOString();
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: Error) => error,
  );

beforeEach(() => rows.clear());

test("only a setup token passes the paste check", () => {
  expect(claudeSetupTokenProblem("")).toBeNull();
  expect(claudeSetupTokenProblem(`  ${token}\n`)).toBeNull();
  for (const pasted of [
    "sk-ant-oat01-short",
    `sk-ant-api03-${"k".repeat(80)}`,
    `${token} trailing words`,
    `sk-ant-oat01-${"T".repeat(5000)}`,
  ])
    expect(claudeSetupTokenProblem(pasted)).toBe(
      "That isn't a Claude setup token. Run claude setup-token and paste what it prints.",
    );
  expect(() => saveClaudeToken("owner", "sk-ant-oat01-short")).toThrow();
  expect(rows.size).toBe(0);
});

test("the token is stored encrypted per owner and read back only by its owner", async () => {
  await saveClaudeToken("owner", token);
  const stored = rows.get("owner/claude") ?? "";
  expect(stored).not.toContain(token);
  expect(stored).not.toContain("sk-ant");
  expect(Buffer.from(stored, "base64url").toString("utf8")).not.toContain("sk-ant");
  expect(await claudeConnectionStatus("owner")).toBe("connected");
  expect((await readClaudeToken("owner"))?.token).toBe(token);
  // Another owner has no connection, and this owner's row does not open under their key.
  expect(await claudeConnectionStatus("outsider")).toBe("not-connected");
  rows.set("outsider/claude", stored);
  expect(await failure(readClaudeToken("outsider"))).toBeInstanceOf(Error);
  // Nor does it open as another connection of the same owner.
  rows.set("owner/codex", stored);
  const { codexConnected } = await import("./codex-connection.server");
  expect(await failure(codexConnected("owner"))).toBeInstanceOf(Error);
});

test("without a connection Claude turns get no owner token (the server token), and Remove clears it", async () => {
  expect(await readClaudeToken("owner")).toBeNull();
  expect(await readClaudeAccess("owner")).toEqual({ token: null });
  await saveClaudeToken("owner", token);
  const access = await readClaudeAccess("owner");
  expect(access).toMatchObject({ token });
  expect(Date.parse("since" in access ? access.since : "")).toBeGreaterThan(Date.now() - 5000);
  expect((await readClaudeToken("owner"))?.token).toBe(token);
  await removeClaudeToken("owner");
  expect(rows.get("owner/claude")).toBe("");
  expect(await readClaudeToken("owner")).toBeNull();
  expect(await claudeConnectionStatus("owner")).toBe("not-connected");
});

test("a refusal of the stored token marks it rejected; other tokens and older refusals do not", async () => {
  await saveClaudeToken("owner", token);
  const before = new Date(Date.now() - 60_000).toISOString();
  expect(await markClaudeRejected("owner", { fingerprint: fingerprint(token), at: before })).toBe(
    false,
  );
  const other = `sk-ant-oat01-${"O".repeat(80)}`;
  expect(await markClaudeRejected("owner", { fingerprint: fingerprint(other), at: now() })).toBe(
    false,
  );
  expect(await claudeConnectionStatus("owner")).toBe("connected");

  const refusal = { fingerprint: fingerprint(token), at: now() };
  expect(await markClaudeRejected("owner", refusal)).toBe(true);
  expect(await claudeConnectionStatus("owner")).toBe("rejected");
  // Never a silent fallback: the send is refused with the reconnect message.
  const refused = await failure(readClaudeToken("owner"));
  expect(refused).toBeInstanceOf(ClaudeRejectedError);
  expect(refused).toMatchObject({
    message: "Claude refused your token. Reconnect Claude Code in Connections.",
  });
  // The sandbox is told to hold Claude prompts, never handed the server token instead.
  expect(await readClaudeAccess("owner")).toEqual({ rejected: true });

  // Pasting the token again is a fresh try: the old refusal no longer counts.
  await new Promise((resolve) => setTimeout(resolve, 5));
  await saveClaudeToken("owner", token);
  expect(await markClaudeRejected("owner", refusal)).toBe(false);
  expect((await readClaudeToken("owner"))?.token).toBe(token);
});
