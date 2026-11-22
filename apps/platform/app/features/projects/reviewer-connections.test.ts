import { beforeEach, expect, mock, test } from "bun:test";

// The `connection:<kind>` rows, as DynamoDB would hold them: only what the web wrote.
const rows = new Map<string, string>();
// The rest of the store is never reached here (and never calls AWS: no request is sent).
const store = await import("./store.server");
void mock.module("./store.server", () => ({
  ...store,
  readConnectionSecret: async (owner: string, kind: string) => rows.get(`${owner}/${kind}`) ?? null,
  writeConnectionSecret: async (owner: string, kind: string, ciphertext: string) => {
    rows.set(`${owner}/${kind}`, ciphertext);
  },
  listProjects: async () => [],
}));
// Who is signed in: the allowlisted owner (4242) or a reviewer.
type Signed = { ownerId: string; enabled: boolean; reviewer: { until: string } | null };
const owner: Signed = { ownerId: "4242", enabled: true, reviewer: null };
const reviewer: Signed = {
  ownerId: "reviewer-1",
  enabled: true,
  reviewer: { until: "2026-12-01" },
};
let session = owner;
void mock.module("../auth/auth.server", () => ({ readSession: async () => session }));
process.env.BETTER_AUTH_SECRET ??= "test-secret-".repeat(4);
process.env.BETTER_AUTH_URL = "https://doable.test";
process.env.DOABLE_GITHUB_ALLOWLIST = "4242";

const { codexConnectionResponse } = await import("../connections/codex-route.server");
const { claudeConnectionResponse } = await import("../connections/claude-route.server");
const { saveConnectionSecret } = await import("./connection-secret.server");

const credential = JSON.stringify({
  kind: "codex-subscription",
  accessToken: "synthetic-access",
  refreshToken: "synthetic-refresh",
  idToken: "synthetic-id",
  accountId: "account",
  expiresAt: new Date(Date.now() + 5 * 3600_000).toISOString(),
});

/** What the Connections dialog posts. */
type ConnectionAction = { action: string; token?: string };

function request(path: string, action?: ConnectionAction) {
  const headers = { origin: "https://doable.test", "sec-fetch-site": "same-origin" };
  return action
    ? new Request(`https://doable.test${path}`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(action),
      })
    : new Request(`https://doable.test${path}`, { headers });
}

const codex = (action?: ConnectionAction) => codexConnectionResponse(request("/api/codex", action));
const claude = (action?: ConnectionAction) =>
  claudeConnectionResponse(request("/api/claude", action));

beforeEach(async () => {
  rows.clear();
  session = owner;
  await saveConnectionSecret("4242", "codex", credential);
});

test("a connected owner never enables Codex for reviewers, who cannot manage the connection", async () => {
  session = reviewer;
  const status = await codex();
  expect(await status.json()).toEqual({ connected: false, provided: true });
  const before = rows.get("4242/codex");
  for (const action of ["disconnect", "start", "poll"]) {
    const response = await codex({ action });
    expect(response.status).toBe(403);
    expect(JSON.stringify(await response.json())).not.toContain("synthetic");
  }
  // The owner's credential is untouched and no reviewer row was written.
  expect(rows.get("4242/codex")).toBe(before);
  expect([...rows.keys()]).toEqual(["4242/codex"]);

  // The owner still manages it.
  session = owner;
  expect(await (await codex({ action: "disconnect" })).json()).toEqual({
    connected: false,
  });
  session = reviewer;
  expect(await (await codex()).json()).toEqual({
    connected: false,
    provided: true,
  });
});

test("a reviewer's Claude apps use the server token; they cannot paste or remove one", async () => {
  session = reviewer;
  expect(await (await claude()).json()).toEqual({
    status: "not-connected",
    provided: true,
  });
  const token = `sk-ant-oat01-${"R".repeat(80)}`;
  expect((await claude({ action: "connect", token })).status).toBe(403);
  expect((await claude({ action: "remove" })).status).toBe(403);
  expect(rows.has("reviewer-1/claude")).toBe(false);
});
