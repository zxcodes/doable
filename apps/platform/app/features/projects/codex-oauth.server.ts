import "@tanstack/react-start/server-only";
import { z } from "zod";

const CODEX_CHATGPT_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const CODEX_CHATGPT_ISSUER = "https://auth.openai.com";

export const CodexSubscriptionCredentialSchema = z.strictObject({
  kind: z.literal("codex-subscription"),
  accessToken: z.string().min(1).max(16_384),
  refreshToken: z.string().min(1).max(16_384),
  idToken: z.string().min(1).max(16_384),
  accountId: z.string().min(1).max(256).nullable(),
  expiresAt: z.iso.datetime(),
});
type CodexSubscriptionCredential = z.infer<typeof CodexSubscriptionCredentialSchema>;
const USER_AGENT = "doable/1";
const DEVICE_CODE_TTL_MS = 15 * 60 * 1000;

type FetchImplementation = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const defaultFetch: FetchImplementation = (input, init) => {
  return globalThis.fetch(input, init);
};

const UserCodeResponseSchema = z
  .object({
    device_auth_id: z.string().min(1).max(512),
    user_code: z.string().min(4).max(32),
    interval: z.coerce.number().int().optional(),
    expires_at: z.string().min(1).max(64).optional(),
  })
  .passthrough();

const JwtClaimsSchema = z
  .object({
    chatgpt_account_id: z.string().min(1).max(256).optional(),
    email: z.email().optional(),
    organizations: z
      .array(z.object({ id: z.string().min(1).max(256).optional() }).passthrough())
      .optional(),
    "https://api.openai.com/auth": z
      .object({
        chatgpt_account_id: z.string().min(1).max(256).optional(),
        chatgpt_plan_type: z.string().max(64).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();
type JwtClaims = z.infer<typeof JwtClaimsSchema>;

const DevicePollReadySchema = z
  .object({
    authorization_code: z.string().min(1).max(4096),
    code_verifier: z.string().min(1).max(256),
  })
  .passthrough();

const TokenResponseSchema = z
  .object({
    access_token: z.string().min(1).max(16_384),
    refresh_token: z.string().min(1).max(16_384).optional(),
    id_token: z.string().min(1).max(16_384).optional(),
    expires_in: z.number().int().positive().optional(),
  })
  .passthrough();

const PendingErrorSchema = z
  .object({
    error: z.string().optional(),
    error_description: z.string().optional(),
  })
  .passthrough();

const CodexOauthPendingSchema = z
  .object({
    deviceAuthId: z.string().min(1).max(512),
    userCode: z.string().min(4).max(32),
    expiresAt: z.iso.datetime(),
    pollIntervalMs: z.number().int().min(1_000).max(60_000),
  })
  .strict();
type CodexOauthPending = z.infer<typeof CodexOauthPendingSchema>;

type CodexDevicePollOutcome =
  | { status: "pending"; pollIntervalMs?: number }
  | { status: "expired" }
  | { status: "denied" }
  | {
      status: "authorized";
      credential: CodexSubscriptionCredential;
    };

function intervalMs(seconds: number | undefined): number {
  if (seconds === undefined || seconds < 1) return 5_000;
  return Math.min(Math.max(seconds * 1_000, 1_000), 60_000);
}

function decodeJwtPayload(token: string): JwtClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const remainder = padded.length % 4;
    const base64 = remainder === 0 ? padded : `${padded}${"=".repeat(4 - remainder)}`;
    return JwtClaimsSchema.parse(JSON.parse(atob(base64)));
  } catch {
    return null;
  }
}

function accountIdFromClaims(claims: JwtClaims | null): string | null {
  return (
    claims?.chatgpt_account_id ??
    claims?.["https://api.openai.com/auth"]?.chatgpt_account_id ??
    claims?.organizations?.[0]?.id ??
    null
  );
}

function extractCodexAccountId(tokens: { access_token: string; id_token?: string }): string | null {
  return (
    accountIdFromClaims(tokens.id_token ? decodeJwtPayload(tokens.id_token) : null) ??
    accountIdFromClaims(decodeJwtPayload(tokens.access_token))
  );
}

function credentialFromTokens(
  tokens: z.infer<typeof TokenResponseSchema>,
  previous?: CodexSubscriptionCredential,
  now = Date.now(),
): CodexSubscriptionCredential {
  const refreshToken = tokens.refresh_token ?? previous?.refreshToken;
  if (!refreshToken) throw new Error("ChatGPT Codex login did not return a refresh token.");
  const idToken = tokens.id_token ?? previous?.idToken;
  if (!idToken) throw new Error("ChatGPT Codex login did not return an id token.");
  const accountId = extractCodexAccountId(tokens) ?? previous?.accountId ?? null;
  return CodexSubscriptionCredentialSchema.parse({
    kind: "codex-subscription",
    accessToken: tokens.access_token,
    refreshToken,
    idToken,
    accountId,
    expiresAt: new Date(now + (tokens.expires_in ?? 3600) * 1000).toISOString(),
  });
}

export async function startCodexDeviceAuthorization(input?: {
  fetchImpl?: FetchImplementation;
  now?: Date;
  signal?: AbortSignal;
}): Promise<CodexOauthPending> {
  const fetchImpl = input?.fetchImpl ?? defaultFetch;
  const response = await fetchImpl(`${CODEX_CHATGPT_ISSUER}/api/accounts/deviceauth/usercode`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": USER_AGENT,
    },
    body: JSON.stringify({ client_id: CODEX_CHATGPT_CLIENT_ID }),
    signal: input?.signal,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("ChatGPT device login could not be started.");
  }
  const body = UserCodeResponseSchema.parse(await response.json());
  const now = input?.now ?? new Date();
  const openaiExpiry = body.expires_at ? Date.parse(body.expires_at) : Number.NaN;
  return CodexOauthPendingSchema.parse({
    deviceAuthId: body.device_auth_id,
    userCode: body.user_code,
    expiresAt: Number.isFinite(openaiExpiry)
      ? new Date(openaiExpiry).toISOString()
      : new Date(now.getTime() + DEVICE_CODE_TTL_MS).toISOString(),
    pollIntervalMs: intervalMs(body.interval),
  });
}

async function exchangeAuthorizationCode(input: {
  authorizationCode: string;
  codeVerifier: string;
  fetchImpl: FetchImplementation;
  signal?: AbortSignal;
}): Promise<z.infer<typeof TokenResponseSchema>> {
  const response = await input.fetchImpl(`${CODEX_CHATGPT_ISSUER}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: input.authorizationCode,
      redirect_uri: `${CODEX_CHATGPT_ISSUER}/deviceauth/callback`,
      client_id: CODEX_CHATGPT_CLIENT_ID,
      code_verifier: input.codeVerifier,
    }).toString(),
    signal: input.signal,
  });
  if (!response.ok) throw new Error("ChatGPT Codex token exchange failed.");
  return TokenResponseSchema.parse(await response.json());
}

/** ChatGPT refused the stored refresh token: only signing in again restores Codex access. */
export class CodexRefreshRejectedError extends Error {
  constructor() {
    super("ChatGPT refused the Codex refresh token.");
    this.name = "CodexRefreshRejectedError";
  }
}

export async function refreshCodexSubscriptionCredential(input: {
  credential: CodexSubscriptionCredential;
  fetchImpl?: FetchImplementation;
  now?: Date;
  signal?: AbortSignal;
}): Promise<CodexSubscriptionCredential> {
  input.signal?.throwIfAborted();
  const fetchImpl = input.fetchImpl ?? defaultFetch;
  const response = await fetchImpl(`${CODEX_CHATGPT_ISSUER}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: input.credential.refreshToken,
      client_id: CODEX_CHATGPT_CLIENT_ID,
    }).toString(),
    signal: input.signal,
  });
  if (!response.ok) {
    await response.body?.cancel();
    // The token endpoint refuses a revoked or expired refresh token (invalid_grant) with 400 or
    // 401; anything else (5xx, rate limits) may pass on a retry.
    if (response.status === 400 || response.status === 401) throw new CodexRefreshRejectedError();
    throw new Error("ChatGPT Codex token refresh failed.");
  }
  const tokens = TokenResponseSchema.parse(await response.json());
  return credentialFromTokens(tokens, input.credential, (input.now ?? new Date()).getTime());
}

export function credentialNeedsRefresh(
  credential: CodexSubscriptionCredential,
  now = Date.now(),
  skewMs = 10 * 60 * 1000,
): boolean {
  return Date.parse(credential.expiresAt) - now <= skewMs;
}

export async function pollCodexDeviceAuthorization(input: {
  pending: CodexOauthPending;
  fetchImpl?: FetchImplementation;
  now?: Date;
  signal?: AbortSignal;
}): Promise<CodexDevicePollOutcome> {
  const now = input.now ?? new Date();
  if (Date.parse(input.pending.expiresAt) <= now.getTime()) return { status: "expired" };
  const fetchImpl = input.fetchImpl ?? defaultFetch;
  const response = await fetchImpl(`${CODEX_CHATGPT_ISSUER}/api/accounts/deviceauth/token`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": USER_AGENT,
    },
    body: JSON.stringify({
      device_auth_id: input.pending.deviceAuthId,
      user_code: input.pending.userCode,
    }),
    signal: input.signal,
  });
  if (response.ok) {
    const ready = DevicePollReadySchema.safeParse(await response.json());
    if (!ready.success) return { status: "pending" };
    const tokens = await exchangeAuthorizationCode({
      authorizationCode: ready.data.authorization_code,
      codeVerifier: ready.data.code_verifier,
      fetchImpl,
      signal: input.signal,
    });
    const credential = credentialFromTokens(tokens, undefined, now.getTime());
    return { status: "authorized", credential };
  }

  let error = "authorization_pending";
  try {
    const body = PendingErrorSchema.parse(await response.json());
    error = body.error ?? error;
  } catch {
    // Non-JSON pending responses stay pending until the challenge expires.
  }
  if (error === "expired_token" || error === "expired") return { status: "expired" };
  if (error === "access_denied" || error === "denied") return { status: "denied" };
  if (error === "slow_down") {
    return {
      status: "pending",
      pollIntervalMs: Math.min(input.pending.pollIntervalMs * 2, 60_000),
    };
  }
  // Official Codex CLI treats 403 and 404 as "user has not finished the code yet".
  return { status: "pending" };
}
