import { expect, test } from "bun:test";

import type { TranscriptItem } from "@doable/protocol/transcript";

import type { ChatTurn } from "../workspace/chat";
import {
  captionText,
  handoffSettled,
  initialVoiceLoop,
  isPreviewRequest,
  ReplyWatcher,
  shouldListen,
  voiceCaptions,
  voiceHeadline,
  voiceLoop,
  voiceOrbState,
  type VoiceEvent,
  type VoiceLane,
  type VoiceLoop,
  type VoiceWorld,
} from "./voice-mode";

const idle: VoiceWorld = {
  recorder: "idle",
  activated: true,
  connected: true,
  starting: false,
  sending: false,
  undelivered: false,
  working: false,
  replying: false,
  speaking: false,
};

const run = (...events: VoiceEvent[]) =>
  events.reduce<VoiceLoop>((loop, event) => voiceLoop(loop, event), initialVoiceLoop);

const base = { executionId: "e", revision: 0, turn: { turnId: "1" } };
function turn(id: string, overrides: Partial<ChatTurn> = {}): ChatTurn {
  return {
    id,
    prompt: `prompt ${id}`,
    startedAt: "2026-11-22T10:00:00.000Z",
    items: [],
    ...overrides,
  };
}
function reply(id: string, text: string, at: string) {
  return { ...base, id, kind: "assistant_message", text, streaming: false, createdAt: at } as const;
}
function edit(id: string, at: string, status: "applied" | "proposed" = "applied"): TranscriptItem {
  return {
    ...base,
    id,
    kind: "file_change",
    status,
    changes: [{ path: "/mnt/workspace/chat/app/src/App.jsx", kind: "update", diff: null }],
    createdAt: at,
  };
}

test("a full hands-free round: listen, transcribe, send, build, then listen again", () => {
  let loop = initialVoiceLoop;
  expect(shouldListen(loop, idle)).toBe(true);
  expect(voiceOrbState(loop, { ...idle, recorder: "listening" })).toBe("listening");
  expect(voiceHeadline(loop, { ...idle, recorder: "listening" }, "claude")).toBe("Listening");
  // Silence ended the recording: the orb spins while the sentence is written down.
  expect(voiceOrbState(loop, { ...idle, recorder: "transcribing" })).toBe("transcribing");
  expect(voiceHeadline(loop, { ...idle, recorder: "transcribing" }, "claude")).toBe("Got it");
  // The sentence goes to the send; nothing listens until the page shows the send.
  loop = voiceLoop(loop, { type: "handoff" });
  expect(shouldListen(loop, idle)).toBe(false);
  expect(voiceOrbState(loop, idle)).toBe("sending");
  const sending = { ...idle, sending: true };
  expect(handoffSettled(loop, sending)).toBe(true);
  loop = voiceLoop(loop, { type: "settled" });
  expect(shouldListen(loop, sending)).toBe(false);
  const working = { ...idle, working: true };
  expect(shouldListen(loop, working)).toBe(false);
  expect(voiceOrbState(loop, working)).toBe("building");
  expect(voiceHeadline(loop, working, "codex")).toBe("Codex is working");
  expect(voiceHeadline(loop, { ...working, replying: true }, "codex")).toBe("Codex");
  expect(voiceHeadline(loop, working, "both")).toBe("Claude and Codex are working");
  // The turn ended: hands-free listening resumes by itself.
  expect(shouldListen(loop, idle)).toBe(true);
});

test("pause stops listening until resumed, whatever the conversation does", () => {
  const paused = run({ type: "toggle" });
  expect(paused.phase).toBe("paused");
  expect(shouldListen(paused, idle)).toBe(false);
  expect(voiceOrbState(paused, { ...idle, working: true })).toBe("idle");
  expect(voiceHeadline(paused, idle, "claude")).toBe("Paused. Tap the orb to resume");
  // Stop during a paused turn keeps it paused; failures do not override a pause.
  expect(voiceLoop(paused, { type: "stop" }).phase).toBe("paused");
  expect(voiceLoop(paused, { type: "microphone-failed" }).phase).toBe("paused");
  expect(shouldListen(voiceLoop(paused, { type: "toggle" }), idle)).toBe(true);
});

test("Stop during a turn keeps the loop hands-free for the next sentence", () => {
  const loop = run({ type: "stop" });
  expect(loop.phase).toBe("active");
  expect(shouldListen(loop, idle)).toBe(true);
});

test("no speech asks to try again and waits for it", () => {
  const loop = run({ type: "no-speech" });
  expect(voiceHeadline(loop, idle, "claude")).toBe("I didn't catch that");
  expect(voiceOrbState(loop, idle)).toBe("idle");
  expect(shouldListen(loop, idle)).toBe(false);
  expect(shouldListen(voiceLoop(loop, { type: "retry" }), idle)).toBe(true);
  // Tapping the orb is also a retry.
  expect(shouldListen(voiceLoop(loop, { type: "toggle" }), idle)).toBe(true);
});

test("a blocked microphone says so, points to typing and never retries by itself", () => {
  const loop = run({ type: "microphone-failed" });
  expect(voiceHeadline(loop, idle, "claude")).toContain("type instead");
  expect(voiceOrbState(loop, idle)).toBe("error");
  expect(shouldListen(loop, idle)).toBe(false);
});

test("a failed transcription or an unsendable sentence is never silent", () => {
  const transcription = run({ type: "transcription-failed" });
  expect(voiceHeadline(transcription, idle, "claude")).toBe("Couldn't write that down");
  expect(shouldListen(transcription, idle)).toBe(false);
  const send = run({ type: "send-unavailable", text: "Make it blue" });
  expect(send).toEqual({ phase: "failed", reason: "send", text: "Make it blue" });
  expect(shouldListen(send, idle)).toBe(false);
});

test("a failed delivery holds the loop until it is retried or discarded", () => {
  const loop = run({ type: "handoff" });
  const failed = { ...idle, undelivered: true };
  expect(handoffSettled(loop, failed)).toBe(true);
  const settled = voiceLoop(loop, { type: "settled" });
  expect(shouldListen(settled, failed)).toBe(false);
  expect(voiceHeadline(settled, failed, "claude")).toBe("Message not sent");
  expect(shouldListen(settled, idle)).toBe(true);
});

test("never listens while a reply is read aloud, the sandbox starts or the stream is down", () => {
  expect(shouldListen(initialVoiceLoop, { ...idle, speaking: true })).toBe(false);
  expect(shouldListen(initialVoiceLoop, { ...idle, starting: true })).toBe(false);
  expect(shouldListen(initialVoiceLoop, { ...idle, connected: false })).toBe(false);
  expect(shouldListen(initialVoiceLoop, { ...idle, recorder: "listening" })).toBe(false);
});

test("a page opened straight into voice mode waits for a tap before it listens", () => {
  const fresh = { ...idle, activated: false };
  expect(shouldListen(initialVoiceLoop, fresh)).toBe(false);
  expect(voiceHeadline(initialVoiceLoop, fresh, "claude")).toBe("Tap the orb to start");
  expect(shouldListen(initialVoiceLoop, idle)).toBe(true);
});

test("a short request to see the app opens the preview; a longer sentence is a message", () => {
  for (const text of [
    "Show me the app.",
    "open the preview",
    "Can you show me the app, please?",
    "Let me see it",
    "okay, open the app",
    "Show the preview again",
  ])
    expect(isPreviewRequest(text)).toBe(true);
  for (const text of [
    "Open a page that lists my recipes",
    "Show me how the login works and then fix it",
    "Make the app green",
    "show me",
  ])
    expect(isPreviewRequest(text)).toBe(false);
});

test("captions read replies as plain sentences", () => {
  expect(
    captionText(
      "## Done\n\nYour page is **up**. See [the preview](http://x) and `src/App.jsx`:\n\n```js\nconst a = 1;\n```\n- Sourdough\n- Rye",
    ),
  ).toBe("Done Your page is up. See the preview and src/App.jsx: Sourdough Rye");
  expect(captionText("Edit snake_case_name *now*")).toBe("Edit snake_case_name now");
});

test("the caption stream shows the newest exchanges, both sides interleaved and labelled", () => {
  const claude: VoiceLane = {
    agent: "claude",
    queued: null,
    turns: [
      turn("1", {
        items: [reply("r0", "Earlier.", "2026-11-22T09:00:00.000Z")],
        outcome: { status: "ready" },
      }),
      turn("2", {
        items: [
          reply("r1", "On it.", "2026-11-22T10:00:01.000Z"),
          edit("e1", "2026-11-22T10:00:03.000Z"),
        ],
      }),
    ],
  };
  const codex: VoiceLane = {
    agent: "codex",
    queued: "Make it green",
    turns: [
      turn("7", {
        items: [reply("c1", "Sure.", "2026-11-22T10:00:02.000Z")],
        outcome: { status: "stopped" },
      }),
    ],
  };
  const solo = voiceCaptions([claude]);
  expect(solo.map((caption) => caption.kind)).toEqual(["user", "reply", "user", "reply", "step"]);
  expect(solo.every((caption) => !("agent" in caption) || caption.agent === undefined)).toBe(true);
  const race = voiceCaptions([claude, codex], 10);
  expect(race.map((caption) => [caption.kind, "agent" in caption ? caption.agent : null])).toEqual([
    ["user", null],
    ["reply", "claude"],
    ["user", null],
    ["reply", "claude"],
    ["reply", "codex"],
    ["step", "claude"],
    ["outcome", "codex"],
    ["queued", null],
  ]);
  expect(voiceCaptions([claude, codex], 3).map((caption) => caption.kind)).toEqual([
    "step",
    "outcome",
    "queued",
  ]);
});

test("read aloud speaks each reply this page watched finish, once, and never replays history", () => {
  const watcher = new ReplyWatcher();
  const done = (text: string) =>
    turn("1", {
      items: [reply("r", text, "2026-11-22T10:00:01.000Z")],
      outcome: { status: "ready" },
    });
  // A finished turn found on load is history.
  expect(watcher.take([{ agent: "claude", queued: null, turns: [done("Old.")] }])).toEqual([]);
  const live = turn("2", { items: [reply("r", "Working", "2026-11-22T10:00:01.000Z")] });
  expect(watcher.take([{ agent: "claude", queued: null, turns: [live] }])).toEqual([]);
  const finished = {
    ...live,
    items: [reply("r", "Your **page** is up.", "2026-11-22T10:00:05.000Z")],
    outcome: { status: "ready" } as const,
  };
  expect(watcher.take([{ agent: "claude", queued: null, turns: [finished] }])).toEqual([
    { key: "claude:2", agent: "claude", text: "Your page is up." },
  ]);
  expect(watcher.take([{ agent: "claude", queued: null, turns: [finished] }])).toEqual([]);
  // A stopped turn is not read.
  const stopped = turn("3");
  watcher.take([{ agent: "claude", queued: null, turns: [stopped] }]);
  expect(
    watcher.take([
      { agent: "claude", queued: null, turns: [{ ...stopped, outcome: { status: "stopped" } }] },
    ]),
  ).toEqual([]);
});
