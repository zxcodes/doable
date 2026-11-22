import { afterEach, beforeEach, expect, test } from "bun:test";

const origin = "http://127.0.0.1:3000";
process.env.BETTER_AUTH_URL = origin;
process.env.BETTER_AUTH_SECRET ??= "reviewer-test-secret-".repeat(3);
process.env.GITHUB_CLIENT_ID ??= "test-client";
process.env.GITHUB_CLIENT_SECRET ??= "test-client-secret";
process.env.DOABLE_GITHUB_ALLOWLIST = "4242";

const { handleAuth, readSession, seedReviewers } = await import("./auth.server");
const { codexOwnerFor, reviewerForOwner, reviewerMode, sandboxClaudeSource } =
  await import("./reviewers.server");

const password = "reviewers-only-passphrase";
const tomorrow = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const saved = { ...process.env };

test("reviewer sandbox credentials never fall back to the owner's source", () => {
  const local = {
    DOABLE_LOCAL_TOKEN_FILE: "/owner",
    DOABLE_LOCAL_REVIEWER_TOKEN_FILE: "/reviewer",
  };
  const remote = {
    DOABLE_SANDBOX_DRIVER: "fargate",
    DOABLE_CLAUDE_SECRET_ARN:
      "arn:aws:secretsmanager:us-west-2:123456789012:secret:doable/claude-Ab1234",
    DOABLE_REVIEWER_CLAUDE_SECRET_ARN:
      "arn:aws:secretsmanager:us-west-2:123456789012:secret:doable/claude-reviewer-Xy5678",
  };
  expect(sandboxClaudeSource("4242", local)).toBe("/owner");
  expect(sandboxClaudeSource("reviewer-1", local)).toBe("/reviewer");
  expect(sandboxClaudeSource("4242", remote)).toBe(remote.DOABLE_CLAUDE_SECRET_ARN);
  expect(sandboxClaudeSource("reviewer-5", remote)).toBe(remote.DOABLE_REVIEWER_CLAUDE_SECRET_ARN);
  for (const env of [
    { DOABLE_LOCAL_TOKEN_FILE: "/owner" },
    { ...local, DOABLE_LOCAL_REVIEWER_TOKEN_FILE: "/owner" },
    { ...remote, DOABLE_REVIEWER_CLAUDE_SECRET_ARN: "" },
    { ...remote, DOABLE_REVIEWER_CLAUDE_SECRET_ARN: remote.DOABLE_CLAUDE_SECRET_ARN },
    { ...remote, DOABLE_REVIEWER_CLAUDE_SECRET_ARN: "doable/claude-reviewer" },
  ])
    expect(() => sandboxClaudeSource("reviewer-2", env)).toThrow(
      "Reviewer Claude access isn't configured",
    );
});

beforeEach(() => {
  process.env.DOABLE_REVIEWERS = "on";
  process.env.DOABLE_REVIEWER_PASSWORD = password;
  process.env.DOABLE_REVIEWERS_UNTIL = tomorrow();
});
afterEach(() => {
  for (const key of ["DOABLE_REVIEWERS", "DOABLE_REVIEWER_PASSWORD", "DOABLE_REVIEWERS_UNTIL"])
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
});

/** What a client could post to Better Auth's email routes. */
type AuthBody = { email: string; password: string; name?: string; newPassword?: string };

function post(path: string, body: AuthBody) {
  return handleAuth(
    new Request(`${origin}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify(body),
    }),
  );
}

const signIn = (email: string, secret = password) =>
  post("/api/auth/sign-in/email", { email, password: secret });

/** The browser's cookie header after a sign-in response. */
function cookieOf(response: Response) {
  return new Headers({
    cookie: response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; "),
  });
}

test("reviewer mode is off unless switched on with a password and a future end", () => {
  const now = Date.parse("2026-11-22T12:00:00.000Z");
  const on = { DOABLE_REVIEWERS: "on", DOABLE_REVIEWER_PASSWORD: password };
  expect(reviewerMode({}, now)).toBeNull();
  expect(
    reviewerMode({ ...on, DOABLE_REVIEWERS: "off", DOABLE_REVIEWERS_UNTIL: "2027-01-01" }, now),
  ).toBeNull();
  // No end date, a malformed one, a past one and a short password all keep it closed.
  expect(reviewerMode(on, now)).toBeNull();
  expect(reviewerMode({ ...on, DOABLE_REVIEWERS_UNTIL: "soon" }, now)).toBeNull();
  expect(reviewerMode({ ...on, DOABLE_REVIEWERS_UNTIL: "2026-11-21" }, now)).toBeNull();
  expect(
    reviewerMode(
      { ...on, DOABLE_REVIEWER_PASSWORD: "short", DOABLE_REVIEWERS_UNTIL: "2027-01-01" },
      now,
    ),
  ).toBeNull();
  // A date alone lasts through that UTC day.
  expect(reviewerMode({ ...on, DOABLE_REVIEWERS_UNTIL: "2026-11-22" }, now)?.until).toBe(
    "2026-11-23T00:00:00.000Z",
  );
  expect(reviewerMode({ ...on, DOABLE_REVIEWERS_UNTIL: "2026-11-22T11:59:59Z" }, now)).toBeNull();
});

test("reviewers are their own owners and have no claim on another account's Codex", () => {
  expect(reviewerForOwner("reviewer-3")?.email).toBe("reviewer3@doable.farmaan.dev");
  expect(reviewerForOwner("reviewer-6")).toBeUndefined();
  expect(reviewerForOwner("4242")).toBeUndefined();
  expect(codexOwnerFor("reviewer-2")).toBeNull();
  expect(codexOwnerFor("4242")).toBe("4242");
  expect(codexOwnerFor("777")).toBe("777");
});

test("seeding is idempotent and follows the configured password", async () => {
  const first = await seedReviewers("first-passphrase-1");
  // A changed password updates the five accounts; it never creates them again.
  expect(await seedReviewers("second-passphrase-2")).toEqual({ created: 0, updated: 5 });
  expect(await seedReviewers("second-passphrase-2")).toEqual({ created: 0, updated: 5 });
  expect(first.created + first.updated).toBe(5);
  process.env.DOABLE_REVIEWER_PASSWORD = "second-passphrase-2";
  expect((await signIn("reviewer1@doable.farmaan.dev", "first-passphrase-1")).status).toBe(401);
  expect((await signIn("reviewer1@doable.farmaan.dev", "second-passphrase-2")).status).toBe(200);
  expect(await seedReviewers(password)).toEqual({ created: 0, updated: 5 });
});

test("a reviewer signs in as their own owner, and only with the shared password", async () => {
  const response = await signIn("reviewer2@doable.farmaan.dev");
  expect(response.status).toBe(200);
  const session = await readSession(cookieOf(response));
  expect(session?.ownerId).toBe("reviewer-2");
  expect(session?.enabled).toBe(true);
  expect(session?.reviewer?.until).toBe(process.env.DOABLE_REVIEWERS_UNTIL);

  expect((await signIn("reviewer2@doable.farmaan.dev", "wrong-passphrase-0")).status).toBe(401);
  expect((await signIn("reviewer6@doable.farmaan.dev")).status).toBe(401);
  expect((await signIn("someone@example.com")).status).toBe(401);
});

test("sign-up and password routes are never served", async () => {
  for (const path of [
    "/api/auth/sign-up/email",
    "/api/auth/change-password",
    "/api/auth/request-password-reset",
    "/api/auth/reset-password",
    "/api/auth/update-user",
  ])
    expect(
      (await post(path, { email: "new@example.com", password, name: "New", newPassword: password }))
        .status,
    ).toBe(404);
});

test("reviewer sign-in and existing reviewer sessions end when reviewer mode is off or expired", async () => {
  const response = await signIn("reviewer4@doable.farmaan.dev");
  expect(response.status).toBe(200);
  const cookie = cookieOf(response);
  expect((await readSession(cookie))?.ownerId).toBe("reviewer-4");

  process.env.DOABLE_REVIEWERS = "off";
  expect((await signIn("reviewer4@doable.farmaan.dev")).status).toBe(404);
  expect(await readSession(cookie)).toBeNull();
  const publicSession = await handleAuth(
    new Request(`${origin}/api/auth/get-session`, { headers: cookie }),
  );
  expect(await publicSession.json()).toBeNull();

  process.env.DOABLE_REVIEWERS = "on";
  process.env.DOABLE_REVIEWERS_UNTIL = new Date(Date.now() - 1000).toISOString();
  expect((await signIn("reviewer4@doable.farmaan.dev")).status).toBe(404);
  expect(await readSession(cookie)).toBeNull();

  // Switched back on, the same session is a reviewer again (the kill switch is not a sign-out).
  process.env.DOABLE_REVIEWERS_UNTIL = tomorrow();
  expect((await readSession(cookie))?.ownerId).toBe("reviewer-4");
});
