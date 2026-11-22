import { expect, test } from "bun:test";

import type { TranscriptItem } from "@doable/protocol/transcript";

import type { ChatTurn } from "../workspace/chat";
import { planStates } from "../workspace/transcript-plan";
import { ReplyReader } from "./read-aloud";
import {
  captionText,
  handoffSettled,
  initialVoiceLoop,
  isPreviewRequest,
  planText,
  questionText,
  replyAnnouncement,
  requestedPreview,
  shouldDiscardRecording,
  shouldListen,
  VOICE_UNSUPPORTED,
  voiceCaptions,
  voiceOrbLabel,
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
  supported: true,
  activated: true,
  overlay: false,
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
  expect(voiceLoop(paused, { type: "failed", reason: "microphone" }).phase).toBe("paused");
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
  const loop = run({ type: "failed", reason: "microphone" });
  expect(voiceHeadline(loop, idle, "claude")).toContain("type instead");
  expect(voiceOrbState(loop, idle)).toBe("error");
  expect(shouldListen(loop, idle)).toBe(false);
});

test("a failed transcription or an unsendable sentence is never silent", () => {
  const transcription = run({ type: "failed", reason: "transcription" });
  expect(voiceHeadline(transcription, idle, "claude")).toBe("Couldn't write that down");
  expect(shouldListen(transcription, idle)).toBe(false);
  const held = run({ type: "hold", text: "Make it blue" });
  expect(held).toEqual({ phase: "held", text: "Make it blue" });
  expect(shouldListen(held, idle)).toBe(false);
});

test("a held sentence is never dropped until it is sent or discarded", () => {
  const held = run({ type: "hold", text: "Make it blue" });
  for (const event of [
    { type: "toggle" },
    { type: "retry" },
    { type: "stop" },
    { type: "pause" },
    { type: "no-speech" },
    { type: "settled" },
    { type: "failed", reason: "microphone" },
  ] satisfies VoiceEvent[])
    expect(voiceLoop(held, event)).toEqual(held);
  expect(voiceHeadline(held, { ...idle, connected: false }, "claude")).toBe(
    "Not sent yet. Waiting for the connection",
  );
  expect(voiceHeadline(held, idle, "claude")).toBe("Not sent yet. Try again to send it");
  expect(voiceOrbLabel(held, idle)).toBe("Try again");
  // Sending it (Try again once connected) or Discard are the only ways out.
  expect(voiceLoop(held, { type: "handoff" }).phase).toBe("handoff");
  expect(voiceLoop(held, { type: "discard" }).phase).toBe("active");
});

test("a background tab pauses the loop and never resumes it by itself", () => {
  const paused = run({ type: "pause" });
  expect(paused.phase).toBe("paused");
  expect(shouldListen(paused, idle)).toBe(false);
  expect(voiceHeadline(paused, idle, "claude")).toBe("Paused. Tap the orb to resume");
  expect(voiceOrbLabel(paused, idle)).toBe("Resume listening");
  // A failure on screen is not replaced by the pause.
  expect(voiceLoop(run({ type: "no-speech" }), { type: "pause" }).phase).toBe("failed");
});

test("the preview overlay pauses listening, drops a recording, and resumes when closed", () => {
  const open = { ...idle, overlay: true };
  expect(shouldListen(initialVoiceLoop, open)).toBe(false);
  expect(voiceHeadline(initialVoiceLoop, open, "claude")).toBe("Paused while the preview is open");
  expect(shouldDiscardRecording({ ...open, recorder: "listening" })).toBe(true);
  expect(shouldDiscardRecording({ ...open, recorder: "transcribing" })).toBe(false);
  expect(shouldListen(initialVoiceLoop, idle)).toBe(true);
});

test("a reply read aloud drops an unfinished recording instead of sending it", () => {
  expect(shouldDiscardRecording({ ...idle, recorder: "listening", speaking: true })).toBe(true);
  expect(shouldDiscardRecording({ ...idle, recorder: "starting", speaking: true })).toBe(true);
  // A turn that starts mid-recording lets it finish: the sentence queues.
  expect(shouldDiscardRecording({ ...idle, recorder: "listening", working: true })).toBe(false);
});

test("without voice support it says so and never pretends to listen", () => {
  const unsupported = { ...idle, supported: false };
  expect(shouldListen(initialVoiceLoop, unsupported)).toBe(false);
  expect(voiceHeadline(initialVoiceLoop, unsupported, "claude")).toBe(VOICE_UNSUPPORTED);
  expect(voiceOrbState(initialVoiceLoop, unsupported)).toBe("idle");
  const pending = { ...idle, supported: undefined };
  expect(shouldListen(initialVoiceLoop, pending)).toBe(false);
  expect(voiceHeadline(initialVoiceLoop, pending, "claude")).toBe("Getting ready");
});

test("audio the browser keeps suspended asks for a tap, not 'I didn't catch that'", () => {
  const loop = run({ type: "failed", reason: "needs-tap" });
  expect(voiceHeadline(loop, idle, "claude")).toBe("Tap the orb to start");
  expect(voiceOrbLabel(loop, idle)).toBe("Start listening");
  expect(voiceOrbState(loop, idle)).toBe("idle");
  expect(shouldListen(voiceLoop(loop, { type: "toggle" }), idle)).toBe(true);
});

test("the orb is named for what pressing it does", () => {
  expect(voiceOrbLabel(initialVoiceLoop, idle)).toBe("Pause listening");
  expect(voiceOrbLabel(initialVoiceLoop, { ...idle, activated: false })).toBe("Start listening");
  expect(voiceOrbLabel(run({ type: "no-speech" }), idle)).toBe("Try again");
});

test("conversation problems show in the headline, but never over the live microphone", () => {
  const world = { ...idle, error: "This conversation is unavailable." };
  expect(voiceHeadline(initialVoiceLoop, world, "claude")).toBe(world.error);
  expect(voiceHeadline(initialVoiceLoop, { ...world, recorder: "listening" }, "claude")).toBe(
    "Listening",
  );
  expect(voiceHeadline(initialVoiceLoop, { ...world, recorder: "transcribing" }, "claude")).toBe(
    "Got it",
  );
  expect(voiceHeadline(initialVoiceLoop, { ...idle, connected: false }, "claude")).toBe(
    "Connecting",
  );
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

test("the caption stream shows the whole conversation, both sides interleaved and labelled", () => {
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
  const long: VoiceLane = {
    ...claude,
    turns: Array.from({ length: 12 }, (_, index) =>
      turn(String(index), {
        items: [
          reply(
            `r${index}`,
            `Reply ${index}.`,
            `2026-11-22T10:${String(index).padStart(2, "0")}:00.000Z`,
          ),
        ],
        outcome: { status: "ready" },
      }),
    ),
  };
  // Every exchange stays, oldest first, so the owner can scroll back through it.
  expect(voiceCaptions([long]).filter((caption) => caption.kind === "user")).toHaveLength(12);
  expect(voiceCaptions([long])[0]).toMatchObject({ kind: "user", key: "user:claude:0" });
});

test("in a race, a spoken request opens the side it names, else the newest exposed app", () => {
  const previews = [
    { agent: "claude", exposedAt: "2026-11-22T10:05:00.000Z", projectId: "a" },
    { agent: "codex", exposedAt: "2026-11-22T10:07:00.000Z", projectId: "b" },
  ] as const;
  expect(requestedPreview("Show me the app", previews)?.projectId).toBe("b");
  expect(requestedPreview("Show me Claude's app", previews)?.projectId).toBe("a");
  expect(requestedPreview("open the codex preview", previews)?.projectId).toBe("b");
  expect(requestedPreview("show me claude", previews)?.projectId).toBe("a");
  expect(requestedPreview("Make Claude's app green", previews)).toBeUndefined();
  expect(requestedPreview("Show me the app", [])).toBeUndefined();
});

const ask = (id: string, at: string): TranscriptItem => ({
  ...base,
  id,
  kind: "tool_call",
  tool: "AskUserQuestion",
  status: "completed",
  input: {
    questions: [
      {
        question: "Which style?",
        options: [{ label: "Modern" }, { label: "Rustic" }, { label: "Minimal" }],
      },
    ],
  },
  output: null,
  createdAt: at,
});
const todo = (id: string, at: string, statuses: string[]): TranscriptItem => ({
  ...base,
  id,
  kind: "tool_call",
  tool: "TodoWrite",
  status: "completed",
  input: { todos: statuses.map((status, index) => ({ content: `Task ${index + 1}`, status })) },
  output: null,
  createdAt: at,
});

const plan = (item: TranscriptItem) => planText(planStates([item]).get(item));

test("questions and plans read as sentences, in captions and aloud", () => {
  expect(questionText(ask("q", "2026-11-22T10:00:02.000Z"))).toBe(
    "Which style? Modern, Rustic or Minimal?",
  );
  expect(plan(todo("p", "2026-11-22T10:00:02.000Z", ["completed", "in_progress", "pending"]))).toBe(
    "Step 2 of 3: Task 2",
  );
  expect(plan(todo("p", "2026-11-22T10:00:02.000Z", ["pending", "pending"]))).toBe(
    "Planned 2 steps",
  );
  const asked = turn("5", {
    items: [
      todo("p1", "2026-11-22T10:00:01.000Z", ["pending", "pending"]),
      todo("p2", "2026-11-22T10:00:02.000Z", ["in_progress", "pending"]),
      reply("r", "A couple of choices first.", "2026-11-22T10:00:03.000Z"),
      ask("q", "2026-11-22T10:00:04.000Z"),
    ],
    outcome: { status: "ready" },
  });
  const captions = voiceCaptions([{ agent: "claude", queued: null, turns: [asked] }]);
  // The newer checklist replaces the earlier one; the question is a line of its own.
  expect(captions.map((caption) => caption.kind)).toEqual(["user", "plan", "reply", "question"]);
  expect(replyAnnouncement([{ agent: "claude", queued: null, turns: [asked] }])).toBe(
    "A couple of choices first. Which style? Modern, Rustic or Minimal?",
  );
  const reader = new ReplyReader();
  reader.take([]);
  // Read as it streams: the reply, then the question with its options.
  expect(
    reader.take([{ agent: "claude", queued: null, turns: [{ ...asked, outcome: undefined }] }]),
  ).toEqual([
    { agent: "claude", text: "A couple of choices first." },
    { agent: "claude", text: "Which style?" },
    { agent: "claude", text: "Modern, Rustic or Minimal?" },
  ]);
  expect(reader.take([{ agent: "claude", queued: null, turns: [asked] }])).toEqual([]);
});

test("a hidden tab while the agent works pauses the loop; the turn ending does not resume it", () => {
  const paused = run({ type: "handoff" }, { type: "settled" }, { type: "pause" });
  expect(paused.phase).toBe("paused");
  expect(shouldListen(paused, { ...idle, working: true })).toBe(false);
  expect(shouldListen(paused, idle)).toBe(false);
  expect(voiceOrbState(paused, { ...idle, working: true })).toBe("idle");
});

test("a microphone that never opens ends in Try again, not an endless Listening", () => {
  const loop = run({ type: "failed", reason: "stuck" });
  expect(voiceHeadline(loop, idle, "claude")).toBe("The microphone didn't start");
  expect(voiceOrbLabel(loop, idle)).toBe("Try again");
  expect(shouldListen(voiceLoop(loop, { type: "retry" }), idle)).toBe(true);
});

test("a sentence that finishes after a pause (or a hidden tab) is sent, and the loop stays paused", () => {
  const loop = run({ type: "pause" }, { type: "handoff" });
  expect(loop).toEqual({ phase: "handoff", after: "paused" });
  const settled = voiceLoop(loop, { type: "settled" });
  expect(settled.phase).toBe("paused");
  expect(shouldListen(settled, idle)).toBe(false);
  // An ordinary handoff returns to hands-free.
  expect(voiceLoop(run({ type: "handoff" }), { type: "settled" }).phase).toBe("active");
});

test("a reply read in the browser's voice says so in the headline while it speaks", () => {
  const notice = "Reading aloud with the browser's voice";
  expect(voiceHeadline(initialVoiceLoop, { ...idle, speaking: true }, "claude")).toBe("Claude");
  expect(voiceHeadline(initialVoiceLoop, { ...idle, speaking: true, notice }, "claude")).toBe(
    notice,
  );
  expect(
    voiceHeadline(initialVoiceLoop, { ...idle, working: true, speaking: true, notice }, "codex"),
  ).toBe(notice);
  expect(voiceHeadline(initialVoiceLoop, { ...idle, notice }, "claude")).toBe("Listening");
});
