import { z } from "zod";

import { readSession } from "../auth/auth.server";
import { MAX_SPEECH_CHARS } from "./read-aloud";

/**
 * OpenRouter text-to-speech on the same key as dictation, tried in order: voices are per model,
 * so each entry carries its own (OpenRouter's speech endpoint has no cross-model fallback list).
 * All are in OpenRouter's speech catalog (GET /api/v1/audio/speech/models) with mp3 output.
 */
const SPEECH_MODELS = [
  { model: "elevenlabs/eleven-flash-v2.5", voice: "sarah" },
  { model: "elevenlabs/eleven-turbo-v2.5", voice: "sarah" },
  { model: "microsoft/mai-voice-2.1", voice: "en-US-Harper:MAI-Voice-2.1" },
  { model: "mistralai/voxtral-mini-tts-2603", voice: "en_paul_neutral" },
] as const;
/** After a model fails, start from the next one for a while instead of failing first each time. */
const SKIP_FAILED_MS = 10 * 60_000;
const failedAt = new Map<string, number>();
const SPEECH_TIMEOUT_MS = 30_000;
/** A model must start answering this fast, so two attempts fit inside the client's 15 s wait. */
const SPEECH_HEADERS_MS = 6_000;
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
  const apiKey = session.reviewer ? undefined : process.env.OPENROUTER_API_KEY?.trim();
  // `configured: false` tells the client to stop asking; any other 503 is worth a retry.
  if (!apiKey) return respond("Speech is not configured.", 503, { configured: false });
  const text = await readText(request);
  if (!text) return respond(`Speech takes 1 to ${MAX_SPEECH_CHARS} characters of text.`, 400);
  const limit = limited(session.ownerId, text.length);
  if (limit === "daily")
    return respond("Today's read-aloud allowance is used up.", 429, { limit: "daily" });
  if (limit) return respond("Too many speech requests. Try again soon.", 429, { limit });
  const now = Date.now();
  const order = [
    ...SPEECH_MODELS.filter((entry) => now - (failedAt.get(entry.model) ?? 0) > SKIP_FAILED_MS),
    ...SPEECH_MODELS.filter((entry) => now - (failedAt.get(entry.model) ?? 0) <= SKIP_FAILED_MS),
  ];
  let upstream: Response | undefined;
  // The whole reply (headers and audio) shares one cap; each attempt must also start in time.
  const overall = AbortSignal.any([request.signal, AbortSignal.timeout(SPEECH_TIMEOUT_MS)]);
  for (const entry of order) {
    if (overall.aborted) break;
    const slow = new AbortController();
    const timer = setTimeout(() => slow.abort(), SPEECH_HEADERS_MS);
    try {
      const reply = await fetch("https://openrouter.ai/api/v1/audio/speech", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: entry.model,
          input: text,
          voice: entry.voice,
          response_format: "mp3",
        }),
        signal: AbortSignal.any([overall, slow.signal]),
      });
      clearTimeout(timer);
      const type = reply.headers.get("content-type") ?? "";
      if (reply.ok && reply.body && type.startsWith("audio/")) {
        upstream = reply;
        failedAt.delete(entry.model);
        break;
      }
      // Provider errors are JSON and may echo the text: only the model and status are logged.
      await reply.body?.cancel().catch(() => undefined);
      console.warn(`[speech] ${entry.model} answered ${reply.status}`);
      // The key itself was refused or is out of credit: no other model will do better.
      if (reply.status === 401 || reply.status === 402) break;
    } catch {
      clearTimeout(timer);
      if (request.signal.aborted) break;
      console.warn(`[speech] ${entry.model} did not answer in time`);
    }
    failedAt.set(entry.model, Date.now());
  }
  if (!upstream?.body) return respond("Speech failed.", 502);
  return new Response(upstream.body, {
    headers: { ...headers, "content-type": "audio/mpeg" },
  });
}
