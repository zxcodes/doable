import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { claudeAccessOf, claudeAuthFailed, tokenFingerprint } from "./claude-auth.mjs";

const token = `sk-ant-oat01-${"a".repeat(40)}`;

test("accepts only a setup token, or null for the server token", () => {
  assert.deepEqual(claudeAccessOf({ token }), { token });
  assert.deepEqual(claudeAccessOf({ token: null }), { token: null });
  assert.deepEqual(claudeAccessOf({ rejected: true }), { rejected: true });
  const since = "2026-11-22T00:00:00.000Z";
  assert.deepEqual(claudeAccessOf({ token, since }), { token, since });
  for (const value of [
    null,
    {},
    { token: "" },
    { token: "sk-ant-oat01-short" },
    { token: `sk-ant-api03-${"a".repeat(40)}` },
    { token: `${token}\nEXTRA=1` },
    { token: `sk-ant-oat01-${"a".repeat(5000)}` },
    { token: 42 },
    { token, since: "yesterday" },
    { rejected: true, token },
    { rejected: "yes" },
  ]) assert.equal(claudeAccessOf(value), null, JSON.stringify(value));
});

// The shapes Claude Code 2.1.278 recorded for a refused credential (Doable's fixtures).
test("recognises Claude's refused-credential frames and nothing else", () => {
  assert.equal(claudeAuthFailed({
    type: "assistant", error: "authentication_failed", is_api_error_message: true,
    message: { content: [{ type: "text", text: "Not logged in · Please run /login" }] },
  }), true);
  assert.equal(claudeAuthFailed({
    type: "system", subtype: "api_retry", attempt: 1, error_status: 401, error: "authentication_failed",
  }), true);
  assert.equal(claudeAuthFailed({ type: "result", is_error: true, api_error_status: 401 }), true);
  assert.equal(claudeAuthFailed({ type: "result", is_error: true, api_error_status: 429 }), false);
  assert.equal(claudeAuthFailed({ type: "system", subtype: "api_retry", error_status: 529, error: "overloaded" }), false);
  assert.equal(claudeAuthFailed({ type: "assistant", message: { content: [{ type: "text", text: "authentication_failed" }] } }), false);
});

test("names a token by its SHA-256 digest", () => {
  assert.equal(tokenFingerprint(token), createHash("sha256").update(token).digest("hex"));
  assert.doesNotMatch(tokenFingerprint(token), /sk-ant/u);
});
