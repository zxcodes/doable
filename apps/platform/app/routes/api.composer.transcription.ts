import {
  EventType,
  generateTranscription,
  generationParamsFromBody,
  toServerSentEventsResponse,
  type StreamChunk,
} from "@tanstack/ai";
import type { TranscriptionOptions } from "@tanstack/ai";
import { BaseTranscriptionAdapter } from "@tanstack/ai/adapters";
import { createFileRoute } from "@tanstack/react-router";
import { BufferSource, Input, MP4, WEBM } from "mediabunny";
import { z } from "zod";

import { readSession } from "../features/auth/auth.server";

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_REQUEST_BYTES = Math.ceil(MAX_AUDIO_BYTES / 3) * 4 + 4096;
const DICTATION_MODEL = "openai/gpt-4o-mini-transcribe";
const DICTATION_LANGUAGE = "en";
const headers = { "cache-control": "no-store" };

const TranscriptionResponseSchema = z.object({ text: z.string() });

/** OpenRouter speech-to-text on the same key as every other funded model call. */
class OpenRouterTranscription extends BaseTranscriptionAdapter<typeof DICTATION_MODEL> {
  readonly name = "openrouter";
  constructor(private readonly apiKey: string) {
    super(DICTATION_MODEL);
  }
  async transcribe(options: TranscriptionOptions) {
    const match = /^data:audio\/(webm|mp4);base64,(.+)$/.exec(z.string().parse(options.audio));
    if (!match) throw new Error("Audio is invalid");
    options.logger.request(`activity=transcription provider=openrouter model=${this.model}`, {
      provider: this.name,
      model: this.model,
    });
    const response = await fetch("https://openrouter.ai/api/v1/audio/transcriptions", {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        input_audio: { data: match[2], format: match[1] === "mp4" ? "m4a" : "webm" },
        // Pinned: auto-detection hears short or accented English clips as Urdu or Arabic and
        // writes them in that script, and the agent then answers in that language.
        language: DICTATION_LANGUAGE,
      }),
      signal: options.abortSignal,
    });
    if (!response.ok) throw new Error(`Transcription failed with ${response.status}`);
    const { text } = TranscriptionResponseSchema.parse(await response.json());
    return { id: this.generateId(), model: this.model, text };
  }
}

async function readBody(request: Request) {
  if (Number(request.headers.get("content-length")) > MAX_REQUEST_BYTES)
    throw new Error("Recording size is not allowed");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Recording required");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REQUEST_BYTES) throw new Error("Recording size is not allowed");
      chunks.push(value);
    }
    return generationParamsFromBody("transcription", JSON.parse(Buffer.concat(chunks).toString()));
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function transcription(request: Request) {
  const respond = (error: string, status: number) => Response.json({ error }, { status, headers });
  const origin = URL.parse(process.env.BETTER_AUTH_URL ?? "")?.origin;
  const site = request.headers.get("sec-fetch-site");
  if (
    (site && site !== "same-origin" && site !== "none") ||
    (request.method === "POST" && (!origin || request.headers.get("origin") !== origin))
  )
    return respond("Cross-origin dictation is not allowed.", 403);
  const session = await readSession(request.headers);
  if (!session) return respond("Sign in to continue", 401);
  if (!session.enabled) return respond("Forbidden", 403);
  const apiKey = session.reviewer ? undefined : process.env.OPENROUTER_API_KEY?.trim();
  if (request.method === "GET") return Response.json({ configured: Boolean(apiKey) }, { headers });
  if (!apiKey) return respond("Dictation is not configured.", 503);
  let params;
  try {
    const duration = Number(request.headers.get("x-doable-audio-duration-ms"));
    if (!Number.isFinite(duration) || duration <= 0 || duration > 120_000)
      throw new Error("Recording duration is not allowed");
    params = await readBody(request);
    const audio = z.string().parse(params.input.audio);
    const match = /^data:(audio\/(?:webm|mp4))(?:;[^;]*)*;base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      audio,
    );
    if (!match || match[2]!.length % 4 !== 0) throw new Error("Audio is invalid");
    const size =
      (match[2]!.length / 4) * 3 - (match[2]!.endsWith("==") ? 2 : match[2]!.endsWith("=") ? 1 : 0);
    if (size <= 0 || size > MAX_AUDIO_BYTES) throw new Error("Recording size is not allowed");
    // Inspect actual packet timestamps before spending: a forged duration header
    // must not admit a longer recording. No decoding or outbound file access.
    const bytes = Uint8Array.from(atob(match[2]!), (char) => char.charCodeAt(0));
    const media = new Input({ source: new BufferSource(bytes), formats: [WEBM, MP4] });
    const deadline = setTimeout(() => media.dispose(), 5_000);
    try {
      const tracks = await media.getTracks();
      if (tracks.length !== 1 || tracks[0]!.type !== "audio")
        throw new Error("Audio track required");
      const seconds = await media.computeDuration(tracks);
      if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 120)
        throw new Error("Recording duration is not allowed");
    } finally {
      clearTimeout(deadline);
      media.dispose();
    }
    // Native MIME parameters vary by browser. The provider needs only the
    // container type; strip parameters so codec-list commas cannot split its data URL.
    params.input.audio = `data:${match[1]};base64,${match[2]}`;
  } catch {
    return respond(
      "Dictation requires audio/webm or audio/mp4, at most 120 seconds and 10 MiB.",
      400,
    );
  }
  // Client options cannot select a model, enable retries, or pass provider options.
  const stream = generateTranscription({
    adapter: new OpenRouterTranscription(apiKey),
    audio: params.input.audio,
    stream: true,
    timeout: 30_000,
    abortSignal: request.signal,
    debug: false,
    threadId: params.threadId,
    runId: params.runId,
  });
  async function* redacted(): AsyncIterable<StreamChunk> {
    try {
      for await (const chunk of stream) {
        if (chunk.type === EventType.RUN_ERROR) throw new Error("Transcription failed");
        yield chunk;
      }
    } catch {
      // Provider errors can contain request audio, credentials, or inferred text.
      yield {
        type: EventType.RUN_ERROR,
        message: "Dictation failed. Your draft has not been sent.",
      };
    }
  }
  return toServerSentEventsResponse(redacted(), { headers });
}

export const Route = createFileRoute("/api/composer/transcription")({
  server: {
    handlers: {
      GET: ({ request }) => transcription(request),
      POST: ({ request }) => transcription(request),
    },
  },
});
