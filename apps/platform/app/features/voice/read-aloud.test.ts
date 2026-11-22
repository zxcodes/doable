import { expect, test } from "bun:test";

import type { TranscriptItem } from "@doable/protocol/transcript";

import type { ChatTurn } from "../workspace/chat";
import {
  BROWSER_VOICE_NOTICE,
  MAX_SPEECH_CHARS,
  PlaybackBlockedError,
  ReplyReader,
  speechChunks,
  SpeechQueue,
  SpeechUnavailableError,
  spokenSentences,
  type SpeechVoice,
} from "./read-aloud";
import type { VoiceLane } from "./voice-mode";

const base = { executionId: "e", revision: 0, turn: { turnId: "1" } };
/** A reply message; `streaming` until the provider closes it. */
const reply = (id: string, text: string, streaming = true) =>
  ({
    ...base,
    id,
    kind: "assistant_message",
    text,
    streaming,
    createdAt: "2026-11-22T10:00:01.000Z",
  }) as const;
function tool(id: string): TranscriptItem {
  return {
    ...base,
    id,
    kind: "file_change",
    status: "applied",
    changes: [{ path: "/mnt/workspace/chat/app/src/App.jsx", kind: "update", diff: null }],
    createdAt: "2026-11-22T10:00:02.000Z",
  };
}
const turn = (id: string, items: ChatTurn["items"], outcome?: ChatTurn["outcome"]): ChatTurn => ({
  id,
  prompt: `prompt ${id}`,
  startedAt: "2026-11-22T10:00:00.000Z",
  items,
  outcome,
});
const lane = (agent: VoiceLane["agent"], ...turns: ChatTurn[]): VoiceLane => ({
  agent,
  turns,
  queued: null,
});
const race = (claude: ChatTurn, codex: ChatTurn) => [lane("claude", claude), lane("codex", codex)];
const texts = (lines: { text: string }[]) => lines.map((line) => line.text);

test("a streaming reply gives up each sentence once it is complete, the tail when it ends", () => {
  expect(spokenSentences("Sure. I'll build", false)).toEqual(["Sure."]);
  expect(spokenSentences("Sure. I'll build it now.", false)).toEqual(["Sure."]);
  expect(spokenSentences("Sure. I'll build it now. ", false)).toEqual([
    "Sure.",
    "I'll build it now.",
  ]);
  expect(spokenSentences("Sure. I'll build it now.", true)).toEqual([
    "Sure.",
    "I'll build it now.",
  ]);
  // Dots inside names and numbers are not sentence ends.
  expect(spokenSentences("Open app.tsx and set it to 1.5 now. Done", true)).toEqual([
    "Open app.tsx and set it to 1.5 now.",
    "Done",
  ]);
  // Quotes and brackets close with their sentence.
  expect(spokenSentences('It says "Hello." Then (it waits.) Next', true)).toEqual([
    'It says "Hello."',
    "Then (it waits.)",
    "Next",
  ]);
});

test("Markdown is spoken as words: no code blocks, link targets, bullets or bare URLs", () => {
  const markdown = [
    "## What changed",
    "",
    "I updated **the header** and the [docs](https://example.com/docs).",
    "",
    "```tsx",
    "const answer = 42;",
    "```",
    "",
    "- Run `bun dev`",
    "1. Open https://example.com/app to check",
    "| a | b |",
  ].join("\n");
  expect(spokenSentences(markdown, true)).toEqual([
    "What changed",
    "I updated the header and the docs.",
    "Run bun dev",
    "Open to check",
    "a b",
  ]);
  // An open code fence mid-stream is skipped to its end; the sentence before it is complete.
  expect(spokenSentences("Here is the fix:\n```ts\nconst a = 1. Then b", false)).toEqual([
    "Here is the fix:",
  ]);
  expect(spokenSentences("```\nonly code\n```", true)).toEqual([]);
});

test("abbreviations, numbered steps, URLs and CJK punctuation split where a listener would", () => {
  expect(
    spokenSentences("Use a hook, e.g. useState, vs. a store. Ask Dr. Lee. Done", true),
  ).toEqual(["Use a hook, e.g. useState, vs. a store.", "Ask Dr. Lee.", "Done"]);
  expect(spokenSentences("Step 1. Install it. Then run it.", true)).toEqual([
    "Step 1. Install it.",
    "Then run it.",
  ]);
  // A bare URL goes; the period that ended its sentence stays.
  expect(spokenSentences("It is live at https://example.com/app. Try it", true)).toEqual([
    "It is live at.",
    "Try it",
  ]);
  expect(spokenSentences("完成了。请看看！好吗？", true)).toEqual([
    "完成了。",
    "请看看！",
    "好吗？",
  ]);
  // Other fences and indented code are skipped too.
  expect(
    spokenSentences("Run this:\n~~~\nnpm i\n~~~\n\n    const a = 1;\n\nThen go.", true),
  ).toEqual(["Run this:", "Then go."]);
});

test("stray Markdown marks are not spoken, and a link being written does not move the count", () => {
  expect(spokenSentences("This is **important. And _this", true)).toEqual([
    "This is important.",
    "And this",
  ]);
  expect(spokenSentences("snake_case_name stays.", true)).toEqual(["snake_case_name stays."]);
  // Mid-stream, a link's target (with its dots and spaces) waits until the link closes.
  const partial = spokenSentences("Done. See [the docs](https://x.com/a. b", false);
  const closed = spokenSentences('Done. See [the docs](https://x.com/a "A. B"). Next', false);
  expect(partial).toEqual(["Done."]);
  expect(closed).toEqual(["Done.", "See the docs."]);
});

test("a sentence longer than one request is cut at a space, never through a character", () => {
  const words = Array.from({ length: 400 }, (_, index) => `word${index}`).join(" ");
  const parts = speechChunks(`${words}.`);
  expect(parts.length).toBeGreaterThan(1);
  for (const part of parts) expect(part.length).toBeLessThanOrEqual(MAX_SPEECH_CHARS);
  expect(parts.join(" ")).toBe(`${words}.`);
  const emoji = speechChunks("😀".repeat(600));
  expect(emoji.join("")).toBe("😀".repeat(600));
  for (const part of emoji) expect(part.length).toBeLessThanOrEqual(MAX_SPEECH_CHARS);
  // No half of a pair is left alone at either end.
  for (const part of emoji) expect(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u.test(part)).toBe(false);
});

/** A reader that has seen the page open with nothing running. */
function opened() {
  const reader = new ReplyReader();
  expect(reader.take([])).toEqual([]);
  return reader;
}

test("the reader reads a watched turn as it streams, each sentence once, never history", () => {
  const reader = new ReplyReader();
  // Finished on load: history.
  expect(
    reader.take([
      lane("claude", turn("1", [reply("r", "Old. Reply.", false)], { status: "ready" })),
    ]),
  ).toEqual([]);
  const growing = (text: string, outcome?: ChatTurn["outcome"]) =>
    lane("claude", turn("2", [reply("r", text, !outcome)], outcome));
  expect(reader.take([growing("Sure")])).toEqual([]);
  expect(texts(reader.take([growing("Sure. Building")]))).toEqual(["Sure."]);
  expect(texts(reader.take([growing("Sure. Building the page. Then")]))).toEqual([
    "Building the page.",
  ]);
  expect(reader.take([growing("Sure. Building the page. Then")])).toEqual([]);
  // A tool call after it finishes the message; its tail is read.
  const first = reply("r", "Sure. Building the page. Then styles");
  expect(texts(reader.take([lane("claude", turn("2", [first, tool("t")]))]))).toEqual([
    "Then styles",
  ]);
  expect(
    texts(
      reader.take([
        lane(
          "claude",
          turn("2", [first, tool("t"), reply("s", "All done", false)], { status: "ready" }),
        ),
      ]),
    ),
  ).toEqual(["All done"]);
});

test("a page that opens or reconnects mid-turn reads only what arrives afterwards", () => {
  const reader = new ReplyReader();
  expect(reader.take([lane("claude", turn("1", [reply("r", "Already. Said. Now")]))])).toEqual([]);
  expect(
    texts(reader.take([lane("claude", turn("1", [reply("r", "Already. Said. Now new. ")]))])),
  ).toEqual(["Now new."]);
  // The stream dropped and came back with more of the turn: that replay is not read.
  reader.catchUp();
  const replayed = lane("claude", turn("1", [reply("r", "Already. Said. Now new. Missed. ")]));
  expect(reader.take([replayed])).toEqual([]);
  expect(
    texts(
      reader.take([
        lane("claude", turn("1", [reply("r", "Already. Said. Now new. Missed. Fresh. ")])),
      ]),
    ),
  ).toEqual(["Fresh."]);
});

test("a stopped turn reads a closed message's last sentence, never an open one's; a hush mutes the rest", () => {
  const reader = opened();
  reader.take([lane("claude", turn("1", [reply("r", "First. Sec")]))]);
  expect(
    reader.take([lane("claude", turn("1", [reply("r", "First. Second")], { status: "stopped" }))]),
  ).toEqual([]);
  reader.take([lane("claude", turn("4", [reply("r", "Only")]))]);
  expect(
    texts(
      reader.take([
        lane(
          "claude",
          turn("4", [reply("r", "Only this", false)], { status: "failed", text: "x" }),
        ),
      ]),
    ),
  ).toEqual(["Only this"]);
  const live = lane("claude", turn("2", [reply("r", "One. Two")]));
  expect(texts(reader.take([live]))).toEqual(["One."]);
  reader.hush([live]);
  expect(reader.take([lane("claude", turn("2", [reply("r", "One. Two. Three. ")]))])).toEqual([]);
  // The next turn reads again.
  expect(texts(reader.take([lane("claude", turn("3", [reply("r", "Hi. ")]))]))).toEqual(["Hi."]);
});

test("in a race one side's reply holds the floor until it ends, and each reply says whose it is", () => {
  const reader = opened();
  expect(
    texts(
      reader.take(
        race(turn("a", [reply("r", "On it. Making")]), turn("b", [reply("r", "Hello. There. ")])),
      ),
    ),
  ).toEqual(["Claude. On it."]);
  // Codex waits while Claude is mid-reply.
  expect(
    texts(
      reader.take(
        race(
          turn("a", [reply("r", "On it. Making the app. ")]),
          turn("b", [reply("r", "Hello. There. ")]),
        ),
      ),
    ),
  ).toEqual(["Making the app."]);
  // Claude's reply ended (a tool call followed): Codex speaks.
  expect(
    texts(
      reader.take(
        race(
          turn("a", [reply("r", "On it. Making the app. "), tool("t")]),
          turn("b", [reply("r", "Hello. There. ")]),
        ),
      ),
    ),
  ).toEqual(["Codex. Hello.", "There."]);
});

test("a label never pushes a request over the limit", () => {
  const reader = opened();
  const long = `${"a".repeat(MAX_SPEECH_CHARS - 2)}.`;
  reader.take(race(turn("a", []), turn("b", [])));
  const lines = reader.take(race(turn("a", [reply("r", long, false)]), turn("b", [])));
  expect(lines[0]?.text.startsWith("Claude. ")).toBe(true);
  for (const line of lines) expect(line.text.length).toBeLessThanOrEqual(MAX_SPEECH_CHARS);
});

type Deferred = {
  promise: Promise<string>;
  resolve: (clip: string) => void;
  reject: (error: Error) => void;
};
function deferred(): Deferred {
  let resolve!: (clip: string) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<string>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** A fake voice: each fetch and each playback waits until the test settles it. */
function fakeVoice({ fallback = true } = {}) {
  const fetches = new Map<string, Deferred & { signal: AbortSignal }>();
  const plays: {
    clip: string;
    signal: AbortSignal;
    end: () => void;
    fail: (error: Error) => void;
  }[] = [];
  const spoken: string[] = [];
  const log: string[] = [];
  const voice: SpeechVoice<string> = {
    synthesize(text, signal) {
      log.push(`fetch ${text}`);
      const entry = { ...deferred(), signal };
      signal.addEventListener("abort", () => entry.reject(new Error("aborted")));
      fetches.set(text, entry);
      return entry.promise;
    },
    play(clip, signal) {
      log.push(`play ${clip}`);
      return new Promise<void>((resolve, reject) => {
        signal.addEventListener("abort", () => resolve());
        plays.push({ clip, signal, end: resolve, fail: reject });
      });
    },
    hasFallback: () => fallback,
    async speakFallback(text) {
      log.push(`browser ${text}`);
      spoken.push(text);
    },
  };
  return { voice, fetches, plays, spoken, log };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the queue plays in order, fetching one ahead, and is busy from fetch to the last end", async () => {
  const fake = fakeVoice();
  const queue = new SpeechQueue(fake.voice, 0);
  const changes: boolean[] = [];
  queue.subscribe(() => changes.push(queue.busy));
  queue.enqueue(["One.", "Two.", "Three."]);
  // Busy at once, before any audio arrived.
  expect(queue.busy).toBe(true);
  await tick();
  expect(fake.log).toEqual(["fetch One.", "fetch Two."]);
  // The second sentence's audio arriving first does not jump the queue.
  fake.fetches.get("Two.")?.resolve("clip-2");
  await tick();
  expect(fake.plays).toHaveLength(0);
  fake.fetches.get("One.")?.resolve("clip-1");
  await tick();
  expect(fake.plays.map((play) => play.clip)).toEqual(["clip-1"]);
  fake.plays[0]?.end();
  await tick();
  // Two plays while Three is fetched.
  expect(fake.plays.map((play) => play.clip)).toEqual(["clip-1", "clip-2"]);
  expect(fake.log).toContain("fetch Three.");
  fake.plays[1]?.end();
  fake.fetches.get("Three.")?.resolve("clip-3");
  await tick();
  expect(queue.busy).toBe(true);
  fake.plays[2]?.end();
  await tick();
  expect(queue.busy).toBe(false);
  expect(changes).toEqual([true, false]);
  expect(fake.spoken).toEqual([]);
});

test("a sentence queued while one plays is fetched at once, not after it ends", async () => {
  const fake = fakeVoice();
  const queue = new SpeechQueue(fake.voice, 0);
  queue.enqueue(["One."]);
  await tick();
  fake.fetches.get("One.")?.resolve("clip-1");
  await tick();
  expect(fake.plays).toHaveLength(1);
  queue.enqueue(["Two."]);
  expect(fake.log).toContain("fetch Two.");
});

test("listening waits a moment after the last sentence ends", async () => {
  const fake = fakeVoice();
  const queue = new SpeechQueue(fake.voice, 30);
  queue.enqueue(["One."]);
  await tick();
  fake.fetches.get("One.")?.resolve("clip-1");
  await tick();
  fake.plays[0]?.end();
  await tick();
  expect(queue.busy).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(queue.busy).toBe(false);
});

test("cancel stops playback and aborts every pending fetch at once", async () => {
  const fake = fakeVoice();
  const queue = new SpeechQueue(fake.voice, 0);
  queue.enqueue(["One.", "Two.", "Three."]);
  await tick();
  fake.fetches.get("One.")?.resolve("clip-1");
  await tick();
  const playing = fake.plays[0];
  queue.cancel();
  expect(queue.busy).toBe(false);
  expect(playing?.signal.aborted).toBe(true);
  expect(fake.fetches.get("Two.")?.signal.aborted).toBe(true);
  await tick();
  // Nothing more plays or fetches, and a new run starts clean.
  expect(fake.plays).toHaveLength(1);
  expect(fake.log).not.toContain("fetch Three.");
  queue.enqueue(["Again."]);
  await tick();
  expect(fake.log.at(-1)).toBe("fetch Again.");
  expect(queue.busy).toBe(true);
});

test("an endpoint that refuses hands the rest to the browser's voice, and says why", async () => {
  const fake = fakeVoice();
  const queue = new SpeechQueue(fake.voice, 0);
  queue.enqueue(["One.", "Two."]);
  await tick();
  fake.fetches.get("One.")?.reject(new SpeechUnavailableError("Allowance used up"));
  fake.fetches.get("Two.")?.reject(new SpeechUnavailableError("Allowance used up"));
  await tick();
  await tick();
  expect(fake.spoken).toEqual(["One.", "Two."]);
  expect(queue.busy).toBe(false);
  // Later sentences go straight to the browser's voice, no fetch.
  queue.enqueue(["Three."]);
  expect(queue.notice).toBe("Allowance used up");
  await tick();
  expect(fake.spoken).toEqual(["One.", "Two.", "Three."]);
  expect(fake.log.filter((entry) => entry.startsWith("fetch"))).toHaveLength(2);
});

test("blocked autoplay stops fetching and uses the browser's voice until a gesture unblocks it", async () => {
  const fake = fakeVoice();
  const queue = new SpeechQueue(fake.voice, 0);
  const notices: (string | undefined)[] = [];
  queue.subscribe(() => notices.push(queue.notice));
  queue.enqueue(["One.", "Two."]);
  await tick();
  fake.fetches.get("One.")?.resolve("clip-1");
  await tick();
  fake.plays[0]?.fail(new PlaybackBlockedError());
  await tick();
  await tick();
  expect(fake.spoken).toEqual(["One.", "Two."]);
  expect(notices).toContain(BROWSER_VOICE_NOTICE);
  expect(queue.busy).toBe(false);
  expect(queue.needsGesture).toBe(true);
  // The next run, still without a gesture, fetches nothing.
  const fetched = fake.log.filter((entry) => entry.startsWith("fetch")).length;
  queue.enqueue(["Three."]);
  await tick();
  expect(fake.spoken.at(-1)).toBe("Three.");
  expect(fake.log.filter((entry) => entry.startsWith("fetch"))).toHaveLength(fetched);
  // A gesture primed playback: the natural voice again.
  queue.unblock();
  queue.enqueue(["Four."]);
  await tick();
  expect(fake.log.at(-1)).toBe("fetch Four.");
});

test("a cancelled run's late autoplay rejection does not block the next run", async () => {
  const fake = fakeVoice();
  const queue = new SpeechQueue(fake.voice, 0);
  queue.enqueue(["One."]);
  await tick();
  fake.fetches.get("One.")?.resolve("clip-1");
  await tick();
  const playing = fake.plays[0];
  queue.cancel();
  playing?.fail(new PlaybackBlockedError());
  await tick();
  expect(queue.needsGesture).toBe(false);
});

test("a failed fetch is said by the browser's voice; without one it is skipped", async () => {
  const fake = fakeVoice({ fallback: false });
  const queue = new SpeechQueue(fake.voice, 0);
  queue.enqueue(["One.", "Two."]);
  await tick();
  fake.fetches.get("One.")?.reject(new Error("network"));
  await tick();
  fake.fetches.get("Two.")?.resolve("clip-2");
  await tick();
  await tick();
  expect(fake.plays.map((play) => play.clip)).toEqual(["clip-2"]);
  expect(fake.spoken).toEqual([]);
});
