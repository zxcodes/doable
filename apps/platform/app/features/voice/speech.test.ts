import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { z } from "zod";

// Who is signed in, as the auth server would answer; null is signed out.
let session: { ownerId: string; enabled: boolean } | null = null;
void mock.module("../auth/auth.server", () => ({ readSession: async () => session }));

const { speechResponse } = await import("./speech.server");

const origin = "https://doable.test";
const realFetch = globalThis.fetch;
let calls: { url: string; headers: Headers; body: string }[] = [];
let upstream: () => Response = () =>
  new Response(new Uint8Array([0xff, 0xf3, 1, 2]), { headers: { "content-type": "audio/mpeg" } });

beforeEach(() => {
  process.env.BETTER_AUTH_URL = origin;
  process.env.OPENROUTER_API_KEY = "or-test-key";
  session = { ownerId: "1", enabled: true };
  calls = [];
  // The provider is faked: no request leaves the test.
  globalThis.fetch = Object.assign(
    async (url: string | URL | Request, init?: RequestInit) => {
      const request = new Request(url, init);
      calls.push({ url: request.url, headers: request.headers, body: await request.text() });
      return upstream();
    },
    { preconnect: realFetch.preconnect },
  );
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const speak = (body: string, headers: Record<string, string> = {}) =>
  speechResponse(
    new Request(`${origin}/api/voice/speech`, {
      method: "POST",
      headers: {
        origin,
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
        ...headers,
      },
      body,
    }),
  );

test("a signed-in, allowlisted, same-origin sentence comes back as mp3 from the first voice", async () => {
  const response = await speak(JSON.stringify({ text: "  Your page is up.  " }));
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("audio/mpeg");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([0xff, 0xf3, 1, 2]));
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toBe("https://openrouter.ai/api/v1/audio/speech");
  expect(calls[0]?.headers.get("authorization")).toBe("Bearer or-test-key");
  expect(JSON.parse(calls[0]?.body ?? "")).toEqual({
    model: "elevenlabs/eleven-flash-v2.5",
    input: "Your page is up.",
    voice: "sarah",
    response_format: "mp3",
  });
});

test("a model that fails hands the sentence to the next one, with that model's own voice", async () => {
  let failFirst = true;
  upstream = () => {
    if (failFirst) {
      failFirst = false;
      return Response.json({ error: { message: "model unavailable" } }, { status: 400 });
    }
    return new Response(new Uint8Array([0xff, 0xf3]), {
      headers: { "content-type": "audio/mpeg" },
    });
  };
  session = { ownerId: "fallback", enabled: true };
  const response = await speak(JSON.stringify({ text: "Fallback works." }));
  expect(response.status).toBe(200);
  expect(calls).toHaveLength(2);
  const sent = z.object({ model: z.string(), voice: z.string() });
  const [first, second] = calls.map((call) => sent.parse(JSON.parse(call.body)));
  expect(first?.model).not.toBe(second?.model);
  expect(second?.voice).toBeTruthy();
});

test("cross-origin, signed-out and non-allowlisted requests never reach the provider", async () => {
  expect(
    (await speak(JSON.stringify({ text: "Hi." }), { origin: "https://evil.test" })).status,
  ).toBe(403);
  expect(
    (await speak(JSON.stringify({ text: "Hi." }), { "sec-fetch-site": "cross-site" })).status,
  ).toBe(403);
  session = null;
  expect((await speak(JSON.stringify({ text: "Hi." }))).status).toBe(401);
  session = { ownerId: "2", enabled: false };
  expect((await speak(JSON.stringify({ text: "Hi." }))).status).toBe(403);
  expect(calls).toHaveLength(0);
});

test("only 1 to 1000 characters of text, and nothing else, is accepted", async () => {
  for (const body of [
    "{}",
    JSON.stringify({ text: "" }),
    JSON.stringify({ text: "   " }),
    JSON.stringify({ text: "a".repeat(1001) }),
    JSON.stringify({ text: "Hi.", voice: "onyx" }),
    JSON.stringify({ text: "Hi.", model: "openai/gpt-4o" }),
    JSON.stringify({ text: 42 }),
    "not json",
  ])
    expect((await speak(body)).status).toBe(400);
  expect((await speak(JSON.stringify({ text: "a".repeat(1000) }))).status).toBe(200);
  expect(calls).toHaveLength(1);
});

test("without the key the endpoint is unavailable, so the browser's voice reads", async () => {
  delete process.env.OPENROUTER_API_KEY;
  const response = await speak(JSON.stringify({ text: "Hi." }));
  expect(response.status).toBe(503);
  // Marked as not configured, so the client stops asking (other 503s are retried).
  expect(await response.json()).toMatchObject({ configured: false });
  expect(calls).toHaveLength(0);
});

test("provider errors pass back only a status, never their body", async () => {
  upstream = () =>
    Response.json({ error: { message: "bad request for text: secret words" } }, { status: 400 });
  const response = await speak(JSON.stringify({ text: "secret words" }));
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain("secret");
  upstream = () => new Response("{}", { headers: { "content-type": "application/json" } });
  expect((await speak(JSON.stringify({ text: "Hi." }))).status).toBe(502);
});

test("one owner's burst is limited without slowing another owner", async () => {
  upstream = () => new Response(new Uint8Array([1]), { headers: { "content-type": "audio/mpeg" } });
  session = { ownerId: "77", enabled: true };
  const statuses: number[] = [];
  for (let index = 0; index < 121; index++)
    statuses.push((await speak(JSON.stringify({ text: "Hi." }))).status);
  expect(statuses.slice(0, 120).every((status) => status === 200)).toBe(true);
  expect(statuses[120]).toBe(429);
  session = { ownerId: "78", enabled: true };
  expect((await speak(JSON.stringify({ text: "Hi." }))).status).toBe(200);
});

test("an owner's daily allowance of characters ends with a 429 that says so", async () => {
  upstream = () => new Response(new Uint8Array([1]), { headers: { "content-type": "audio/mpeg" } });
  session = { ownerId: "90", enabled: true };
  const sentence = JSON.stringify({ text: "a".repeat(1000) });
  // 200 full sentences fill the day (paced under the per-minute limit by owner, so use the clock).
  const realNow = Date.now;
  let now = Date.parse("2026-11-22T00:00:00.000Z");
  Date.now = () => now;
  try {
    for (let index = 0; index < 200; index++) {
      now += 1000;
      expect((await speak(sentence)).status).toBe(200);
    }
    now += 1000;
    const response = await speak(sentence);
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ limit: "daily" });
    // The next day starts fresh.
    now = Date.parse("2026-11-23T00:00:01.000Z");
    expect((await speak(sentence)).status).toBe(200);
  } finally {
    Date.now = realNow;
  }
});
