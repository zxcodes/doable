import "@tanstack/react-start/server-only";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { z } from "zod";

import { reviewerAccounts, reviewerForUser, reviewerMode } from "./reviewers.server";

let auth: ReturnType<typeof createAuth> | undefined;

const authEnvironment = z.object({
  BETTER_AUTH_URL: z.url().refine((value) => {
    const url = new URL(value);
    return (
      (value === url.origin || value === `${url.origin}/`) &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
    );
  }),
  BETTER_AUTH_SECRET: z.string().min(32),
  GITHUB_CLIENT_ID: z.string().min(1),
  GITHUB_CLIENT_SECRET: z.string().min(1),
  DOABLE_GITHUB_ALLOWLIST: z.string().optional(),
});
const githubIdList = z.array(z.string().regex(/^[1-9]\d*$/));

function createAuth() {
  const config = authEnvironment.safeParse(process.env);
  if (!config.success) throw new Error("Doable authentication environment is not configured");

  return betterAuth({
    appName: "Doable",
    baseURL: config.data.BETTER_AUTH_URL,
    secret: config.data.BETTER_AUTH_SECRET,
    telemetry: { enabled: false },
    rateLimit: { enabled: true, customRules: { "/sign-in/email": { window: 60, max: 10 } } },
    advanced: {
      ipAddress: {
        ipAddressHeaders:
          process.env.DOABLE_SANDBOX_DRIVER === "fargate" ? ["x-doable-client-ip"] : [],
      },
      ...(config.data.BETTER_AUTH_URL.startsWith("https:") && {
        // Better Auth otherwise prepends __Secure-. Use the stricter host-bound prefix.
        useSecureCookies: false,
        cookiePrefix: "__Host-doable",
        defaultCookieAttributes: { secure: true, sameSite: "lax", path: "/", httpOnly: true },
      }),
    },
    session: {
      expiresIn: 60 * 60 * 8,
      cookieCache: { enabled: true, strategy: "jwe", maxAge: 60 * 60 * 8, refreshCache: false },
    },
    account: {
      storeStateStrategy: "cookie",
      storeAccountCookie: true,
      encryptOAuthTokens: true,
      accountLinking: { enabled: false },
    },
    user: {
      additionalFields: {
        // Reviewer accounts have none; only GitHub accounts are created with it.
        githubId: { type: "string", required: true },
        // Set only when the server seeds a reviewer account (`reviewers.server.ts`).
        reviewer: { type: "string", required: false, input: false },
      },
    },
    // Only the seeded reviewer accounts sign in with a password: nobody can register, and the
    // password routes other than sign-in are not served (see handleAuth).
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12 },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-in/social" && (ctx.body?.scopes || ctx.body?.idToken)) {
          throw new APIError("BAD_REQUEST", { message: "Use Doable's GitHub authorization flow" });
        }
        if (ctx.path === "/sign-in/email" && !reviewerMode()) {
          throw new APIError("FORBIDDEN", { message: "Reviewer sign-in is closed" });
        }
      }),
    },
    socialProviders: {
      github: {
        clientId: config.data.GITHUB_CLIENT_ID,
        clientSecret: config.data.GITHUB_CLIENT_SECRET,
        scope: ["public_repo"],
        // GitHub sends a JSON number even though Better Auth types this field as a string.
        mapProfileToUser: (profile) => ({ githubId: z.coerce.string().parse(profile.id) }),
      },
    },
  });
}

// One seeding per process and password. Better Auth runs without a database here, so its users
// and accounts live in this process's memory (sessions are the encrypted cookie): every web
// process seeds its own copy before its first reviewer sign-in.
let seeded: { password: string; done: Promise<SeedResult> } | undefined;
type SeedResult = { created: number; updated: number };

/**
 * Creates or updates the five reviewer accounts in Better Auth's store, idempotently: a missing
 * user is created, a missing credential linked, and a stored hash that no longer matches the
 * configured password replaced. A user with a reviewer's email that the server did not seed
 * (a GitHub account) is left alone and cannot sign in with a password. Answers what changed.
 */
export async function seedReviewers(password: string) {
  if (seeded?.password !== password) {
    const done = (async () => {
      const ctx = await (auth ??= createAuth()).$context;
      const result: SeedResult = { created: 0, updated: 0 };
      for (const account of reviewerAccounts) {
        const found = await ctx.internalAdapter.findUserByEmail(account.email, {
          includeAccounts: true,
        });
        if (found && reviewerForUser(found.user)?.number !== account.number) continue;
        const user =
          found?.user ??
          (await ctx.internalAdapter.createUser(
            {
              email: account.email,
              name: account.name,
              emailVerified: true,
              reviewer: String(account.number),
            },
            { method: "admin" },
          ));
        const credential = found?.accounts.find((item) => item.providerId === "credential");
        if (!credential) {
          await ctx.internalAdapter.linkAccount({
            userId: user.id,
            providerId: "credential",
            accountId: user.id,
            password: await ctx.password.hash(password),
          });
          result.created += 1;
        } else if (
          !credential.password ||
          !(await ctx.password.verify({ hash: credential.password, password }))
        ) {
          await ctx.internalAdapter.updatePassword(user.id, await ctx.password.hash(password));
          result.updated += 1;
        }
      }
      if (result.created || result.updated)
        console.info(
          `[doable] reviewer accounts: ${result.created} created, ${result.updated} updated`,
        );
      return result;
    })();
    seeded = { password, done };
    // A failed seeding is tried again on the next sign-in.
    done.catch(() => {
      if (seeded?.done === done) seeded = undefined;
    });
  }
  return seeded.done;
}

let reviewerSignIns = 0;

export async function handleAuth(request: Request) {
  // There is deliberately no HTTP route for token retrieval, account linking or profile updates.
  const path = new URL(request.url).pathname;
  const reviewers = reviewerMode();
  const allowed =
    (request.method === "GET" &&
      ["/api/auth/callback/github", "/api/auth/get-session", "/api/auth/error"].includes(path)) ||
    (request.method === "POST" &&
      ["/api/auth/sign-in/social", "/api/auth/sign-out"].includes(path)) ||
    // Reviewer sign-in exists only while reviewer mode is on; sign-up and password changes never.
    (request.method === "POST" && path === "/api/auth/sign-in/email" && reviewers !== null);
  if (!allowed) return new Response(null, { status: 404 });
  if (path === "/api/auth/sign-in/email" && reviewers) {
    if (reviewerSignIns >= 3)
      return Response.json(
        { message: "Try signing in again shortly." },
        { status: 429, headers: { "retry-after": "10", "cache-control": "no-store" } },
      );
    reviewerSignIns++;
    try {
      await seedReviewers(reviewers.password);
      return await authResponse(request);
    } finally {
      reviewerSignIns--;
    }
  }

  if (path === "/api/auth/get-session" && !reviewers) {
    const session = await (auth ??= createAuth()).api.getSession({ headers: request.headers });
    if (session && reviewerForUser(session.user))
      return Response.json(null, { headers: { "cache-control": "no-store" } });
  }
  return authResponse(request);
}

async function authResponse(request: Request) {
  const response = await (auth ??= createAuth()).handler(request);
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}

/**
 * The signed-in owner: a GitHub account (enabled when allowlisted) or, while reviewer mode is on,
 * a reviewer account as its own owner. A reviewer session outside reviewer mode is signed out.
 */
export async function readSession(headers: Headers) {
  const session = await (auth ??= createAuth()).api.getSession({ headers });
  const reviewer = session ? reviewerForUser(session.user) : undefined;
  if (session && reviewer) {
    const mode = reviewerMode();
    if (!mode) return null;
    return {
      ownerId: reviewer.ownerId,
      user: session.user,
      enabled: true,
      reviewer: { until: mode.until },
    };
  }
  const ownerId = session?.user.githubId;
  if (!session || !ownerId || !/^[1-9]\d*$/.test(ownerId)) return null;
  const value = authEnvironment.shape.DOABLE_GITHUB_ALLOWLIST.parse(
    process.env.DOABLE_GITHUB_ALLOWLIST,
  )?.trim();
  const list = githubIdList.safeParse(value ? value.split(",").map((id) => id.trim()) : []);
  return {
    ownerId,
    user: session.user,
    enabled: list.success && list.data.includes(ownerId),
    reviewer: null,
  };
}

/** Server-only, after checking the allowlisted session and project ownership. */
export async function readGitHubToken(headers: Headers) {
  const account = await (auth ??= createAuth()).api
    .getAccessToken({ body: { useAccountCookie: true }, headers })
    .catch(() => null);
  return account?.scopes.includes("public_repo") ? account.accessToken : undefined;
}
