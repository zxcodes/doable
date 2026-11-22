import type { TranscriptItem } from "@doable/protocol/transcript";

import type { ChatTurn } from "../workspace/chat";
import { isPlanItem, planStates, type TranscriptPlan } from "../workspace/transcript-plan";
import { isToolActivity, questionPrompts, type ToolActivityItem } from "../workspace/turn-steps";
import type { OrbAgent, OrbState } from "./orb-motion";

/**
 * Voice mode's hands-free loop (DESIGN.md "Voice mode"), as pure helpers: what the loop wants,
 * when it may listen, what the orb and the headline show, and the caption stream it derives from
 * the thread's journal. Half duplex: it never listens while a message is in flight, a turn runs, a
 * reply is read aloud or the preview is open.
 */

/** Why the loop stopped by itself; each has its own headline. */
export type VoiceFailure =
  | "no-speech"
  | "microphone"
  | "transcription"
  /** The browser kept audio suspended: it needs a tap before it can listen. */
  | "needs-tap"
  /** No Web Audio, so nothing can tell when the owner stops talking. */
  | "no-audio"
  /** The microphone kept not opening (an earlier start never settled). */
  | "stuck";

export type VoiceLoop =
  /** Hands-free: listens whenever the conversation can take a message. */
  | { phase: "active" }
  /**
   * A sentence was just handed to the send; listening waits until the page shows it, then the
   * loop goes back to `after` (a sentence that finished after a pause, or while the tab was
   * hidden, leaves the loop paused).
   */
  | { phase: "handoff"; after: "active" | "paused" }
  | { phase: "paused" }
  | { phase: "failed"; reason: VoiceFailure }
  /**
   * A sentence that could not be sent yet (the conversation was not connected). It stays until it
   * is sent or the owner discards it; nothing else drops it.
   */
  | { phase: "held"; text: string };

export type VoiceEvent =
  /** The orb or Space: pause, resume, or retry a failure. A held sentence stays held. */
  | { type: "toggle" }
  /** The page went to the background or the owner left: stop listening until resumed. */
  | { type: "pause" }
  | { type: "no-speech" }
  | { type: "failed"; reason: Exclude<VoiceFailure, "no-speech"> }
  /** A sentence went to the send. */
  | { type: "handoff" }
  /** The send shows on the page (in flight, failed or running), so the loop is hands-free again. */
  | { type: "settled" }
  /** A sentence arrived while nothing could take it. */
  | { type: "hold"; text: string }
  /** The owner discarded the held sentence. */
  | { type: "discard" }
  | { type: "retry" }
  /** Stop interrupted the turn: hands-free again, unless paused or holding a sentence. */
  | { type: "stop" };

export const initialVoiceLoop: VoiceLoop = { phase: "active" };

export function voiceLoop(loop: VoiceLoop, event: VoiceEvent): VoiceLoop {
  if (loop.phase === "held" && event.type !== "handoff" && event.type !== "discard") return loop;
  switch (event.type) {
    case "toggle":
      return loop.phase === "paused" || loop.phase === "failed"
        ? { phase: "active" }
        : { phase: "paused" };
    case "pause":
      return loop.phase === "active" || loop.phase === "handoff" ? { phase: "paused" } : loop;
    case "no-speech":
      return loop.phase === "active" ? { phase: "failed", reason: "no-speech" } : loop;
    case "failed":
      return loop.phase === "paused" ? loop : { phase: "failed", reason: event.reason };
    case "handoff":
      return { phase: "handoff", after: loop.phase === "paused" ? "paused" : "active" };
    case "settled":
      return loop.phase === "handoff" ? { phase: loop.after } : loop;
    case "hold":
      return { phase: "held", text: event.text };
    case "discard":
      return loop.phase === "held" ? { phase: "active" } : loop;
    case "retry":
      return loop.phase === "failed" ? { phase: "active" } : loop;
    case "stop":
      return loop.phase === "paused" ? loop : { phase: "active" };
  }
}

/** The microphone side, from the recorder that owns it. */
export type VoiceRecorder = "idle" | "starting" | "listening" | "transcribing";

/** The conversation side, derived from the thread's queries and mutations. */
export type VoiceWorld = {
  recorder: VoiceRecorder;
  /**
   * This browser can do voice: speech-to-text is configured and it can record and measure audio.
   * Undefined while that is still being read.
   */
  supported: boolean | undefined;
  /**
   * The owner has interacted with the page, so audio may start. A page opened straight into voice
   * mode waits for a tap first.
   */
  activated: boolean;
  /** The conversation can take a message (its stream is connected). */
  connected: boolean;
  /** A problem with the conversation itself (unavailable, a failed Stop), shown as the headline. */
  error?: string;
  /** The sandbox is starting. */
  starting: boolean;
  /** A message is in flight, or sent but not yet in the journal. */
  sending: boolean;
  /** A message failed to send and waits for Retry or Discard on its caption. */
  undelivered: boolean;
  /** A turn runs. */
  working: boolean;
  /** The newest thing the turn produced is reply text. */
  replying: boolean;
  /** A reply is being read aloud. */
  speaking: boolean;
  /** Read aloud with the browser's own voice (the natural one was unavailable or blocked). */
  notice?: string;
  /** The preview overlay is open: listening pauses behind it. */
  overlay: boolean;
};

type PageWorld = Pick<
  VoiceWorld,
  "supported" | "activated" | "connected" | "error" | "starting" | "speaking" | "notice" | "overlay"
>;

/** The conversation side of the world from the lanes' journals and the page's sends. */
export function conversationWorld(
  lanes: readonly VoiceLane[],
  deliveries: readonly { delivery: { state: "sending" | "failed" | "unconfirmed" } }[],
  page: PageWorld,
): Omit<VoiceWorld, "recorder"> {
  return {
    ...page,
    sending: deliveries.some(({ delivery }) => delivery.state === "sending"),
    undelivered: deliveries.some(({ delivery }) => delivery.state !== "sending"),
    working: lanes.some(isRunning),
    replying: lanes.some((lane) => {
      const latest = lane.turns.at(-1);
      return !!latest && !latest.outcome && latest.items.at(-1)?.kind === "assistant_message";
    }),
  };
}

/** The headline shimmers while the page waits on the agent or the sandbox, not on the owner. */
export function headlineWaiting(loop: VoiceLoop, world: VoiceWorld) {
  if (loop.phase !== "active" && loop.phase !== "handoff") return false;
  if (world.error || world.speaking || world.supported === false) return false;
  if (world.recorder === "listening" || world.recorder === "transcribing") return false;
  return world.starting || world.sending || (world.working && !world.replying);
}

/** Listen only when nothing else talks: hands-free, supported, connected, idle and silent. */
export function shouldListen(loop: VoiceLoop, world: VoiceWorld) {
  return (
    loop.phase === "active" &&
    world.supported === true &&
    world.activated &&
    world.recorder === "idle" &&
    world.connected &&
    !world.starting &&
    !world.sending &&
    !world.undelivered &&
    !world.working &&
    !world.speaking &&
    !world.overlay
  );
}

/**
 * A recording in progress is dropped (never sent) when something must not be recorded over: a
 * reply starts being read aloud, or the preview opens.
 */
export function shouldDiscardRecording(world: VoiceWorld) {
  return (
    (world.recorder === "starting" || world.recorder === "listening") &&
    (world.speaking || world.overlay)
  );
}

/** The handoff ends once the send is visible on the page, whatever its outcome. */
export function handoffSettled(loop: VoiceLoop, world: VoiceWorld) {
  return loop.phase === "handoff" && (world.sending || world.undelivered || world.working);
}

export function voiceOrbState(loop: VoiceLoop, world: VoiceWorld): OrbState {
  if (world.supported === false) return "idle";
  if (loop.phase === "paused" || loop.phase === "held") return "idle";
  if (loop.phase === "failed")
    return loop.reason === "no-speech" || loop.reason === "needs-tap" ? "idle" : "error";
  if (world.recorder === "starting" || world.recorder === "listening") return "listening";
  if (world.recorder === "transcribing") return "transcribing";
  if (loop.phase === "handoff" || world.sending) return "sending";
  if (world.working || world.speaking || world.starting) return "building";
  return "idle";
}

/** The orb's accessible name: what pressing it does now. */
export function voiceOrbLabel(loop: VoiceLoop, world: VoiceWorld) {
  if (loop.phase === "paused") return "Resume listening";
  if (loop.phase === "failed" && loop.reason === "needs-tap") return "Start listening";
  if (loop.phase === "failed" || loop.phase === "held") return "Try again";
  if (!world.activated) return "Start listening";
  return "Pause listening";
}

const agentNames = { claude: "Claude", codex: "Codex", both: "Claude and Codex" } as const;

/** Voice cannot run here: no speech-to-text key, no recorder, or no Web Audio. */
export const VOICE_UNSUPPORTED = "Voice needs a microphone and speech-to-text";

function failureHeadline(reason: VoiceFailure) {
  switch (reason) {
    case "no-speech":
      return "I didn't catch that";
    case "microphone":
      return "The microphone is blocked. Allow it for this site, or type instead.";
    case "transcription":
      return "Couldn't write that down";
    case "needs-tap":
      return "Tap the orb to start";
    case "no-audio":
      return VOICE_UNSUPPORTED;
    case "stuck":
      return "The microphone didn't start";
  }
}

/** The one muted line under the orb: what is happening now, or what went wrong. */
export function voiceHeadline(loop: VoiceLoop, world: VoiceWorld, agent: OrbAgent) {
  const name = agentNames[agent];
  if (world.supported === false) return VOICE_UNSUPPORTED;
  if (loop.phase === "paused") return "Paused. Tap the orb to resume";
  if (loop.phase === "failed") return failureHeadline(loop.reason);
  if (loop.phase === "held")
    return world.connected
      ? "Not sent yet. Try again to send it"
      : "Not sent yet. Waiting for the connection";
  if (world.recorder === "starting" || world.recorder === "listening") return "Listening";
  if (world.recorder === "transcribing") return "Got it";
  if (loop.phase === "handoff") return "Sending";
  // A conversation problem (unavailable, a failed Stop) never covers the live microphone.
  if (world.error) return world.error;
  if (world.overlay) return "Paused while the preview is open";
  if (world.starting) return "Starting workspace";
  if (world.undelivered) return "Message not sent";
  if (world.sending) return "Sending";
  // Never silent about it: the reply is read, just not in the natural voice.
  if (world.speaking && world.notice) return world.notice;
  if (world.working) {
    if (world.replying) return name;
    return agent === "both" ? `${name} are working` : `${name} is working`;
  }
  if (world.speaking) return name;
  if (!world.connected) return "Connecting";
  if (world.supported === undefined) return "Getting ready";
  if (!world.activated) return "Tap the orb to start";
  return "Listening";
}

/**
 * "Show me the app", "open the preview": a short request to see the app opens the preview
 * instead of going to the agent. Longer sentences that merely mention an app are messages.
 */
const PREVIEW_REQUEST =
  /^(?:(?:ok(?:ay)?|hey|so|now|and|please|can you|could you|can i|could i)\s+)*(?:show(?:\s+me)?|open(?:\s+up)?|let\s+me\s+see|see|view|bring\s+up|pull\s+up)\s+(?:me\s+)?(?:(?:the|my|your|our)\s+)?(?:(?:(?:claude|codex)(?:'s|s)?\s+)?(?:app|preview|site|website|page|version|one|it)|(?:claude|codex)(?:'s|s)?)(?:\s+(?:please|now|again))*$/u;

function previewWords(text: string) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isPreviewRequest(text: string) {
  const words = previewWords(text);
  return words.split(" ").length <= 8 && PREVIEW_REQUEST.test(words);
}

/**
 * Which preview a spoken request opens: the side it names in a race ("show me Codex's app"),
 * else the app exposed most recently. Undefined when it is not a request to see the app.
 */
export function requestedPreview<Preview extends { agent: VoiceLane["agent"]; exposedAt: string }>(
  text: string,
  previews: readonly Preview[],
) {
  if (!previews.length || !isPreviewRequest(text)) return undefined;
  const words = previewWords(text);
  const named = previews.find((preview) => new RegExp(`\\b${preview.agent}`, "u").test(words));
  if (named) return named;
  return previews.reduce((newest, preview) =>
    preview.exposedAt > newest.exposedAt ? preview : newest,
  );
}

/**
 * Reply Markdown as plain words, keeping its line breaks: no code blocks (fenced or indented; each
 * leaves a break), images, link targets, inline code marks, headings, quotes, list bullets,
 * emphasis or tables.
 */
export function plainMarkdown(markdown: string) {
  return (
    markdown
      .replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g, "\n\n")
      // Indented code: lines of four spaces or a tab after a blank line, unless they are list items.
      .replace(/(^|\n[ \t]*\n)(?:(?: {4,}|\t)(?![-*+]\s|\d+[.)]\s)[^\n]*(?:\n|$))+/g, "$1\n")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ x]\]\s+)?|\d+[.)]\s+)/gm, "")
      .replace(/(\*\*|__)(.+?)\1/g, "$2")
      .replace(/\*(\S(?:.*?\S)?)\*/g, "$1")
      .replace(/\|/g, " ")
  );
}

/** Reply Markdown as a spoken-style caption: no code, marks, links or list bullets. */
export function captionText(markdown: string) {
  return plainMarkdown(markdown).replace(/\s+/g, " ").trim();
}

/**
 * A caption's words with where each starts in the text: a streaming reply only appends, so a word
 * keeps its position (its key) and only new words fade in.
 */
export function captionWords(text: string) {
  const words: { at: number; word: string }[] = [];
  for (const match of text.matchAll(/\S+/g)) words.push({ at: match.index, word: match[0] });
  return words;
}

/** One side of the conversation: the app's agent and its journal. */
export type VoiceLane = {
  agent: "claude" | "codex";
  turns: readonly ChatTurn[];
  queued: string | null;
};

export type VoiceCaption =
  | { kind: "user"; key: string; text: string }
  | { kind: "reply"; key: string; text: string; agent?: VoiceLane["agent"] }
  | { kind: "step"; key: string; item: ToolActivityItem; agent?: VoiceLane["agent"] }
  | {
      kind: "outcome";
      key: string;
      status: "stopped" | "failed" | "limited";
      agent?: VoiceLane["agent"];
    }
  | { kind: "queued"; key: string; text: string }
  /** The agent asked something (AskUserQuestion): the question and its options, to answer aloud. */
  | { kind: "question"; key: string; text: string; agent?: VoiceLane["agent"] }
  /** The agent's checklist (TodoWrite, TaskCreate/TaskUpdate, Codex's plan): its current step. */
  | { kind: "plan"; key: string; text: string; agent?: VoiceLane["agent"] };

function listed(options: readonly string[]) {
  if (options.length < 2) return options.join("");
  return `${options.slice(0, -1).join(", ")} or ${options.at(-1)}`;
}

/** A question the agent asked, as one sentence per question with its options. */
export function questionText(item: TranscriptItem) {
  const prompts = questionPrompts(item);
  if (!prompts) return undefined;
  return prompts
    .map(({ question, options }) => {
      const labels = options.map((option) => option.label);
      return labels.length ? `${question} ${listed(labels)}?` : question;
    })
    .join(" ");
}

/** The checklist as one line: the step in progress with its place, or the plan's size. */
export function planText(plan: TranscriptPlan | undefined) {
  if (!plan?.steps.length) return undefined;
  const { steps } = plan;
  const index = steps.findIndex((step) => step.status === "in_progress");
  const done = steps.filter((step) => step.status === "completed").length;
  if (index >= 0) return `Step ${index + 1} of ${steps.length}: ${steps[index]?.text}`;
  return done === steps.length
    ? `Finished all ${steps.length} steps`
    : `Planned ${steps.length} ${steps.length === 1 ? "step" : "steps"}`;
}

/** Lines kept: the whole conversation within reason; the stream scrolls back through them. */
const CAPTION_LIMIT = 400;

/** The newest turn of a lane that is running or finished. */
export function isRunning(lane: VoiceLane) {
  const latest = lane.turns.at(-1);
  return !!latest && !latest.outcome;
}

/**
 * The caption stream from the journal: each exchange's sentence, then the replies and tool steps
 * as they happened (both sides interleaved by time in a race, each labelled), then how a turn
 * that did not finish cleanly ended, then a queued sentence.
 */
export function voiceCaptions(lanes: readonly VoiceLane[], limit = CAPTION_LIMIT) {
  const labelled = lanes.length > 1;
  const captions: VoiceCaption[] = [];
  // Each lane's checklist states, once: a later turn's plan carries Claude's earlier tasks.
  const planned = lanes.map((lane) => ({
    lane,
    plans: planStates(lane.turns.flatMap((entry) => entry.items)),
  }));
  const depth = Math.max(0, ...lanes.map((lane) => lane.turns.length));
  for (let back = depth - 1; back >= 0; back--) {
    const turns = planned.flatMap(({ lane, plans }) => {
      const turn = lane.turns.at(-1 - back);
      return turn ? [{ lane, plans, turn }] : [];
    });
    const first = turns[0];
    if (!first) continue;
    captions.push({
      kind: "user",
      key: `user:${first.lane.agent}:${first.turn.id}`,
      text: first.turn.prompt,
    });
    const items: { at: string; caption: VoiceCaption }[] = [];
    for (const { lane, plans, turn } of turns) {
      const agent = labelled ? lane.agent : undefined;
      for (const item of turn.items) {
        const key = `${lane.agent}:${turn.id}:${item.id}`;
        const question = questionText(item);
        const plan = planText(plans.get(item));
        if (item.kind === "assistant_message") {
          const text = captionText(item.text);
          if (text)
            items.push({ at: item.createdAt, caption: { kind: "reply", key, text, agent } });
        } else if (question)
          items.push({
            at: item.createdAt,
            caption: { kind: "question", key, text: question, agent },
          });
        else if (isPlanItem(item)) {
          // A newer checklist replaces the turn's earlier one, as the transcript shows it, and
          // an emptied one clears it.
          if (!plans.has(item)) continue;
          const earlier = items.findIndex(
            ({ caption }) =>
              caption.kind === "plan" && caption.key.startsWith(`${lane.agent}:${turn.id}:`),
          );
          if (earlier >= 0) items.splice(earlier, 1);
          if (plan)
            items.push({ at: item.createdAt, caption: { kind: "plan", key, text: plan, agent } });
        } else if (isToolActivity(item))
          items.push({ at: item.createdAt, caption: { kind: "step", key, item, agent } });
      }
    }
    // Stable: one side's items keep their own order where times tie.
    items.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    for (const { caption } of items) captions.push(caption);
    for (const { lane, turn } of turns) {
      const status = turn.outcome?.status;
      if (status === "stopped" || status === "failed" || status === "limited")
        captions.push({
          kind: "outcome",
          key: `outcome:${lane.agent}:${turn.id}`,
          status,
          agent: labelled ? lane.agent : undefined,
        });
    }
  }
  const queued = lanes.find((lane) => lane.queued !== null)?.queued;
  if (queued) captions.push({ kind: "queued", key: "queued", text: queued });
  return captions.slice(-limit);
}

/** The app the agent exposed most recently, if any, with when its turn ran. */
export function latestExposedApp(turns: readonly ChatTurn[]) {
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = turns[index];
    const app = turn?.exposedApps?.at(-1);
    if (turn && app) return { ...app, exposedAt: turn.endedAt ?? turn.startedAt };
  }
  return undefined;
}

/**
 * What a finished turn says aloud: its last reply text, then a question it asked after that reply
 * (so it can be answered by voice).
 */
export function finalReply(turn: ChatTurn) {
  let question = "";
  for (let index = turn.items.length - 1; index >= 0; index--) {
    const item = turn.items[index];
    if (!item) continue;
    if (item.kind === "assistant_message") {
      const text = captionText(item.text);
      if (text) return question ? `${text} ${question}` : text;
    } else if (!question) question = questionText(item) ?? "";
  }
  return question;
}

/**
 * The polite announcement for screen readers: each side's newest finished reply, once. The
 * captions themselves stay quiet so streaming words are not read one by one.
 */
export function replyAnnouncement(lanes: readonly VoiceLane[]) {
  const labelled = lanes.length > 1;
  return lanes
    .flatMap((lane) => {
      const turn = lane.turns.at(-1);
      const text = turn?.outcome?.status === "ready" ? finalReply(turn) : "";
      if (!text) return [];
      return [labelled ? `${lane.agent === "claude" ? "Claude" : "Codex"}: ${text}` : text];
    })
    .join(" ");
}
