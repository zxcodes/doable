// The owner's own Claude subscription token, supplied by the web for Claude turns. The sandbox
// keeps it in memory only; without one, turns use the server token the sandbox started with.
import { createHash } from "node:crypto";

/** What a turn ends with when Claude refuses the owner's token. */
export const claudeRefused = "Claude refused your token. Reconnect Claude Code in Connections.";

/** A `claude setup-token` result, as the web checks it. */
const setupToken = /^sk-ant-oat01-[\w-]{27,4083}$/u;

/**
 * The web's Claude access: `{ token, since }` to use the owner's token (saved at `since`),
 * `{ token: null }` to use the server token (not connected), `{ rejected: true }` while
 * Connections shows the owner's token refused, or null when the value is malformed.
 */
export function claudeAccessOf(value) {
  if (value !== null && typeof value === "object" && "rejected" in value)
    return value.rejected === true && Object.keys(value).length === 1 ? { rejected: true } : null;
  const { token, since } = value ?? {};
  if (token === null) return { token: null };
  if (typeof token !== "string" || !setupToken.test(token)) return null;
  if (since !== undefined && (typeof since !== "string" || since.length > 64 || !Number.isFinite(Date.parse(since))))
    return null;
  return { token, ...(since === undefined ? {} : { since }) };
}

/**
 * Claude Code refused its credential: the assistant's synthetic error message or an API retry
 * marked `authentication_failed`, or a result that ended on a 401.
 */
export function claudeAuthFailed(frame) {
  if (frame?.error === "authentication_failed") return true;
  return frame?.type === "result" && frame.api_error_status === 401;
}

/** The web recognises a refused token by this digest; the token itself never leaves memory. */
export function tokenFingerprint(token) {
  return createHash("sha256").update(token).digest("hex");
}
