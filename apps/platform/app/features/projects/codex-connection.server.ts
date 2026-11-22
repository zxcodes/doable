import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";

import { CODEX_CHATGPT_VERIFICATION_URI } from "../connections/codex-connection";
import {
  CodexRefreshRejectedError,
  CodexSubscriptionCredentialSchema,
  credentialNeedsRefresh,
  pollCodexDeviceAuthorization,
  refreshCodexSubscriptionCredential,
  startCodexDeviceAuthorization,
} from "./codex-oauth.server";
import {
  clearConnectionSecret,
  loadConnectionSecret,
  saveConnectionSecret,
} from "./connection-secret.server";

type Credential = ReturnType<typeof CodexSubscriptionCredentialSchema.parse>;
type Pending = Awaited<ReturnType<typeof startCodexDeviceAuthorization>>;
const challenges = new Map<string, { pending: Pending; nextPoll: number }>();
/**
 * A Codex turn keeps the access token it started with: app-server cannot refresh it in the
 * sandbox. Hand out only tokens that outlive any realistic turn (and a prompt queued behind it).
 */
const TURN_TOKEN_MARGIN_MS = 60 * 60 * 1000;
const operations = new Map<string, Promise<unknown>>();

// The demo runs one web process. Serialize token rotation and device exchange per owner.
function serial<T>(owner: string, run: () => Promise<T>): Promise<T> {
  const next = (operations.get(owner) ?? Promise.resolve()).catch(() => undefined).then(run);
  operations.set(owner, next);
  return next.finally(() => {
    if (operations.get(owner) === next) operations.delete(owner);
  });
}

function save(owner: string, credential: Credential) {
  return saveConnectionSecret(owner, "codex", JSON.stringify(credential));
}

async function load(owner: string) {
  const value = await loadConnectionSecret(owner, "codex");
  return value === null ? null : CodexSubscriptionCredentialSchema.parse(JSON.parse(value));
}

export async function codexConnected(owner: string) {
  return Boolean((await load(owner))?.accountId);
}

export function startCodexConnection(owner: string) {
  return serial(owner, async () => {
    let current = challenges.get(owner);
    if (!current || Date.parse(current.pending.expiresAt) <= Date.now()) {
      const pending = await startCodexDeviceAuthorization({ signal: AbortSignal.timeout(20_000) });
      current = { pending, nextPoll: Date.now() + pending.pollIntervalMs };
      challenges.set(owner, current);
    }
    const { userCode, expiresAt, pollIntervalMs } = current.pending;
    return { userCode, expiresAt, pollIntervalMs, verificationUri: CODEX_CHATGPT_VERIFICATION_URI };
  });
}

export function pollCodexConnection(owner: string) {
  return serial(owner, async () => {
    const current = challenges.get(owner);
    if (!current) return { status: (await codexConnected(owner)) ? "completed" : "expired" };
    if (Date.now() < current.nextPoll)
      return { status: "pending", pollIntervalMs: current.pending.pollIntervalMs };
    const outcome = await pollCodexDeviceAuthorization({
      pending: current.pending,
      signal: AbortSignal.timeout(20_000),
    });
    if (outcome.status === "pending") {
      current.pending.pollIntervalMs = outcome.pollIntervalMs ?? current.pending.pollIntervalMs;
      current.nextPoll = Date.now() + current.pending.pollIntervalMs;
      return { status: "pending", pollIntervalMs: current.pending.pollIntervalMs };
    }
    challenges.delete(owner);
    if (outcome.status !== "authorized") return { status: outcome.status };
    if (!outcome.credential.accountId) throw new Error("Missing ChatGPT account ID");
    await save(owner, outcome.credential);
    return { status: "completed" };
  });
}

/**
 * Doable's Remove connection. The record is overwritten with an empty value, which reads
 * as not connected; turns already running keep their in-memory token until it expires.
 */
export function disconnectCodex(owner: string) {
  return serial(owner, async () => {
    challenges.delete(owner);
    await clearConnectionSecret(owner, "codex");
  });
}

// Refusals already weighed, by owner and token digest: each sandbox repeats its last one on every
// status poll.
const weighed = new Set<string>();

/**
 * ChatGPT refused the access token the runtime names by digest (sha256) on a turn. When it is the
 * stored one, it counts as expired, so the next Codex send refreshes it first: a refused refresh
 * then asks the owner to reconnect, as at send time. Returns whether it marked anything.
 */
export function markCodexRejected(owner: string, rejection: { fingerprint: string }) {
  const seen = `${owner}:${rejection.fingerprint}`;
  if (weighed.has(seen)) return Promise.resolve(false);
  return serial(owner, async () => {
    const credential = await load(owner);
    const refused =
      credential !== null &&
      createHash("sha256").update(credential.accessToken).digest("hex") === rejection.fingerprint;
    if (credential && refused)
      await save(owner, { ...credential, expiresAt: new Date(0).toISOString() });
    // Only after it was weighed without failing: a failed write is retried on the next poll.
    if (weighed.size >= 1000) weighed.clear();
    weighed.add(seen);
    return refused;
  });
}

/** The stored ChatGPT sign-in was revoked or expired; the owner has to connect ChatGPT again. */
export class CodexReconnectError extends Error {
  constructor() {
    super("Your ChatGPT sign-in expired. Reconnect Codex in Connections.");
    this.name = "CodexReconnectError";
  }
}

/**
 * A usable access token for a Codex turn, refreshing it first when it is close to expiry; null
 * when ChatGPT is not connected. A refused refresh clears the stored credential (unless another
 * process rotated it meanwhile, whose newer token is used), so the account reads as not
 * connected (and offers Connect), and throws CodexReconnectError; any other refresh failure
 * throws as it is and leaves the credential for a retry.
 */
export function readCodexAccess(owner: string) {
  return serial(owner, async () => {
    let credential = await load(owner);
    if (!credential) return null;
    if (credentialNeedsRefresh(credential, Date.now(), TURN_TOKEN_MARGIN_MS)) {
      try {
        credential = await refreshCodexSubscriptionCredential({
          credential,
          signal: AbortSignal.timeout(20_000),
        });
      } catch (error) {
        if (!(error instanceof CodexRefreshRejectedError)) throw error;
        // Another web process may have rotated the refresh token since this one read it; only
        // the token ChatGPT refused is cleared.
        const stored = await load(owner);
        if (stored && stored.refreshToken !== credential.refreshToken) {
          if (!stored.accountId) return null;
          if (credentialNeedsRefresh(stored, Date.now(), TURN_TOKEN_MARGIN_MS)) throw error;
          return { accessToken: stored.accessToken, chatgptAccountId: stored.accountId };
        }
        if (stored) {
          challenges.delete(owner);
          await clearConnectionSecret(owner, "codex");
        }
        throw new CodexReconnectError();
      }
      await save(owner, credential);
    }
    if (!credential.accountId) return null;
    return { accessToken: credential.accessToken, chatgptAccountId: credential.accountId };
  });
}
