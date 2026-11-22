import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";

import { z } from "zod";

import { ClaudeSetupTokenSchema } from "../connections/claude-connection";
import {
  clearConnectionSecret,
  loadConnectionSecret,
  saveConnectionSecret,
} from "./connection-secret.server";

const CredentialSchema = z.strictObject({
  kind: z.literal("claude-setup-token"),
  token: ClaudeSetupTokenSchema,
  // Claude refused this token on a turn; only a new token (or Remove) clears it.
  rejected: z.boolean(),
  savedAt: z.iso.datetime(),
});

/** What the runtime's `GET /status` reports after Claude refused the owner's token. */
export const ClaudeRejectionSchema = z.strictObject({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
  at: z.iso.datetime(),
});

const operations = new Map<string, Promise<unknown>>();
// Refusals already weighed, by owner, token digest and time: each sandbox repeats its last one on
// every status poll.
const weighed = new Set<string>();

// One web process: a rejection mark never overwrites a token saved after it was read.
function serial<T>(owner: string, run: () => Promise<T>): Promise<T> {
  const next = (operations.get(owner) ?? Promise.resolve()).catch(() => undefined).then(run);
  operations.set(owner, next);
  return next.finally(() => {
    if (operations.get(owner) === next) operations.delete(owner);
  });
}

async function load(owner: string) {
  const value = await loadConnectionSecret(owner, "claude");
  return value === null ? null : CredentialSchema.parse(JSON.parse(value));
}

function save(owner: string, credential: z.infer<typeof CredentialSchema>) {
  return saveConnectionSecret(owner, "claude", JSON.stringify(CredentialSchema.parse(credential)));
}

/** The runtime names a refused token by this digest, never by the token itself. */
function claudeTokenFingerprint(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function claudeConnectionStatus(owner: string) {
  const credential = await load(owner);
  if (!credential) return "not-connected" as const;
  return credential.rejected ? ("rejected" as const) : ("connected" as const);
}

/** Doable's check for a Claude subscription: the setup token's shape, then storage. */
export function saveClaudeToken(owner: string, token: string) {
  const parsed = ClaudeSetupTokenSchema.parse(token);
  return serial(owner, () =>
    save(owner, {
      kind: "claude-setup-token",
      token: parsed,
      rejected: false,
      savedAt: new Date().toISOString(),
    }),
  );
}

/** Remove connection: Claude apps go back to Doable's server token. */
export function removeClaudeToken(owner: string) {
  return serial(owner, () => clearConnectionSecret(owner, "claude"));
}

/** Claude refused the owner's token: sends wait for a new one rather than falling back. */
export class ClaudeRejectedError extends Error {
  constructor() {
    super("Claude refused your token. Reconnect Claude Code in Connections.");
    this.name = "ClaudeRejectedError";
  }
}

/**
 * The owner's token for a Claude turn (with when it was saved, so the sandbox can tell a token
 * pasted again from the one it saw refused), or null when Claude Code is not connected (the
 * sandbox then uses Doable's server token). Throws ClaudeRejectedError for a refused token.
 */
export async function readClaudeToken(owner: string) {
  const credential = await load(owner);
  if (!credential) return null;
  if (credential.rejected) throw new ClaudeRejectedError();
  return { token: credential.token, since: credential.savedAt };
}

/**
 * What the sandbox is told for Claude turns: the owner's token, `{ token: null }` for the server
 * token, or `{ rejected: true }` so it holds Claude prompts rather than use the server token.
 */
export async function readClaudeAccess(owner: string) {
  try {
    return (await readClaudeToken(owner)) ?? { token: null };
  } catch (error) {
    if (error instanceof ClaudeRejectedError) return { rejected: true as const };
    throw error;
  }
}

/**
 * Marks the stored token rejected when it is the one the runtime saw Claude refuse, and the
 * refusal came after it was saved (pasting the same token again is a fresh try). Returns whether
 * it marked anything.
 */
export function markClaudeRejected(
  owner: string,
  rejection: z.infer<typeof ClaudeRejectionSchema>,
) {
  const seen = `${owner}:${rejection.fingerprint}:${rejection.at}`;
  if (weighed.has(seen)) return Promise.resolve(false);
  return serial(owner, async () => {
    const credential = await load(owner);
    const refused =
      credential !== null &&
      !credential.rejected &&
      claudeTokenFingerprint(credential.token) === rejection.fingerprint &&
      Date.parse(rejection.at) >= Date.parse(credential.savedAt);
    if (credential && refused) await save(owner, { ...credential, rejected: true });
    // Only after it was weighed without failing: a failed write is retried on the next poll.
    if (weighed.size >= 1000) weighed.clear();
    weighed.add(seen);
    return refused;
  });
}
