import "@tanstack/react-start/server-only";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { z } from "zod";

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
    ...(config.data.BETTER_AUTH_URL.startsWith("https:") && {
      advanced: {
        // Better Auth otherwise prepends __Secure-. Use the stricter host-bound prefix.
        useSecureCookies: false,
        cookiePrefix: "__Host-doable",
        defaultCookieAttributes: { secure: true, sameSite: "lax", path: "/", httpOnly: true },
      },
    }),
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
      additionalFields: { githubId: { type: "string", required: true } },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-in/social" && (ctx.body?.scopes || ctx.body?.idToken)) {
          throw new APIError("BAD_REQUEST", { message: "Use Doable's GitHub authorization flow" });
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

export async function handleAuth(request: Request) {
  // There is deliberately no HTTP route for token retrieval, account linking or profile updates.
  const path = new URL(request.url).pathname;
  const allowed =
    (request.method === "GET" &&
      ["/api/auth/callback/github", "/api/auth/get-session", "/api/auth/error"].includes(path)) ||
    (request.method === "POST" &&
      ["/api/auth/sign-in/social", "/api/auth/sign-out"].includes(path));
  if (!allowed) return new Response(null, { status: 404 });

  const response = await (auth ??= createAuth()).handler(request);
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}

export async function readSession(headers: Headers) {
  const session = await (auth ??= createAuth()).api.getSession({ headers });
  const ownerId = session?.user.githubId;
  if (!session || !ownerId || !/^[1-9]\d*$/.test(ownerId)) return null;
  const value = authEnvironment.shape.DOABLE_GITHUB_ALLOWLIST.parse(
    process.env.DOABLE_GITHUB_ALLOWLIST,
  )?.trim();
  const list = githubIdList.safeParse(value ? value.split(",").map((id) => id.trim()) : []);
  return { ownerId, user: session.user, enabled: list.success && list.data.includes(ownerId) };
}

/** Server-only, after checking the allowlisted session and project ownership. */
export async function readGitHubToken(headers: Headers) {
  const account = await (auth ??= createAuth()).api
    .getAccessToken({ body: { useAccountCookie: true }, headers })
    .catch(() => null);
  return account?.scopes.includes("public_repo") ? account.accessToken : undefined;
}
