import { z } from "zod";

import { readSession } from "../auth/auth.server";
import { MAX_SPEECH_CHARS } from "./read-aloud";

/** OpenRouter text-to-speech on the same key as dictation. One voice, chosen here only. */
const SPEECH_MODEL = "openai/gpt-4o-mini-tts-2025-12-15";
const SPEECH_VOICE = "coral";
const SPEECH_INSTRUCTIONS = "Speak warmly and conversationally, at a natural pace, clearly.";
const SPEECH_TIMEOUT_MS = 30_000;
const MAX_REQUEST_BYTES = 8 * 1024;
/** Sentences one owner may have spoken per minute: a long reply is a few dozen. */
const SPEECH_PER_MINUTE = 120;
/** Characters one owner may have spoken per day (UTC), about four hours of speech. */
const SPEECH_CHARS_PER_DAY = 200_000;
const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff" };

const SpeechRequestSchema = z.strictObject({
  text: z.string().trim().min(1).max(MAX_SPEECH_CHARS),
});

const recent = new Map<string, number[]>();
const spent = new Map<string, { day: string; chars: number }>();

/**
 * A sliding one-minute window and a daily character allowance per owner, in this process.
 * Undefined when the request may go on.
 */
function limited(ownerId: string, chars: number, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  const today = spent.get(ownerId);
  const used = today?.day === day ? today.chars : 0;
  if (used + chars > SPEECH_CHARS_PER_DAY) return "daily" as const;
  const times = (recent.get(ownerId) ?? []).filter((at) => now - at < 60_000);
  recent.set(ownerId, times);
  if (times.length >= SPEECH_PER_MINUTE) return "minute" as const;
  times.push(now);
  spent.set(ownerId, { day, chars: used + chars });
  return undefined;
}

async function readText(request: Request) {
  if (Number(request.headers.get("content-length")) > MAX_REQUEST_BYTES) return undefined;
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REQUEST_BYTES) return undefined;
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  try {
    return SpeechRequestSchema.parse(JSON.parse(Buffer.concat(chunks).toString())).text;
  } catch {
    return undefined;
  }
}

/**
 * `POST /api/voice/speech`: one sentence of a reply as natural speech (audio/mpeg), for voice
 * mode's read-aloud. Same-origin, allowlisted session, at most `MAX_SPEECH_CHARS`. The text and
 * the provider's errors are never logged or passed back.
 */
export async function speechResponse(request: Request) {
  const respond = (error: string, status: number, extra: Record<string, string | boolean> = {}) =>
    Response.json({ error, ...extra }, { status, headers });
  const origin = URL.parse(process.env.BETTER_AUTH_URL ?? "")?.origin;
  const site = request.headers.get("sec-fetch-site");
  if (
    (site && site !== "same-origin" && site !== "none") ||
    !origin ||
    request.headers.get("origin") !== origin
  )
    return respond("Cross-origin speech is not allowed.", 403);
  const session = await readSession(request.headers);
  if (!session) return respond("Sign in to continue", 401);
  if (!session.enabled) return respond("Forbidden", 403);
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  // `configured: false` tells the client to stop asking; any other 503 is worth a retry.
  if (!apiKey) return respond("Speech is not configured.", 503, { configured: false });
  const text = await readText(request);
  if (!text) return respond(`Speech takes 1 to ${MAX_SPEECH_CHARS} characters of text.`, 400);
  const limit = limited(session.ownerId, text.length);
  if (limit === "daily")
    return respond("Today's read-aloud allowance is used up.", 429, { limit: "daily" });
  if (limit) return respond("Too many speech requests. Try again soon.", 429, { limit });
  let upstream: Response;
  try {
    upstream = await fetch("https://openrouter.ai/api/v1/audio/speech", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: SPEECH_MODEL,
        input: text,
        voice: SPEECH_VOICE,
        response_format: "mp3",
        instructions: SPEECH_INSTRUCTIONS,
      }),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(SPEECH_TIMEOUT_MS)]),
    });
  } catch {
    return respond("Speech failed.", 502);
  }
  // Provider errors are JSON and may echo the text: only the status leaves this server.
  const type = upstream.headers.get("content-type") ?? "";
  if (!upstream.ok || !upstream.body || !type.startsWith("audio/")) {
    await upstream.body?.cancel().catch(() => undefined);
    return respond("Speech failed.", 502);
  }
  return new Response(upstream.body, {
    headers: { ...headers, "content-type": "audio/mpeg" },
  });
}
