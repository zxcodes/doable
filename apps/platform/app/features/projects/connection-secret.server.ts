import "@tanstack/react-start/server-only";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

import { readConnectionSecret, writeConnectionSecret, type ConnectionKind } from "./store.server";

/**
 * A connection credential at rest: AES-256-GCM under a key derived per owner and per connection
 * from `BETTER_AUTH_SECRET`, stored as `nonce | tag | ciphertext` in the owner's
 * `connection:<kind>` row. An empty value is a removed connection.
 */
function key(owner: string, kind: ConnectionKind) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("Missing credential encryption key");
  return createHmac("sha256", secret).update(`doable:${kind}:credential:v1:${owner}`).digest();
}

/** Stores the credential's JSON text encrypted; the caller's schema shaped it. */
export async function saveConnectionSecret(owner: string, kind: ConnectionKind, json: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(owner, kind), nonce);
  const encrypted = Buffer.concat([cipher.update(json, "utf8"), cipher.final()]);
  await writeConnectionSecret(
    owner,
    kind,
    Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64url"),
  );
}

/** The decrypted JSON text, or null when the connection was never made or was removed. */
export async function loadConnectionSecret(owner: string, kind: ConnectionKind) {
  const value = await readConnectionSecret(owner, kind);
  if (!value) return null;
  const bytes = Buffer.from(value, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key(owner, kind), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
}

export function clearConnectionSecret(owner: string, kind: ConnectionKind) {
  return writeConnectionSecret(owner, kind, "");
}
