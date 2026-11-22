import type { ChatTurn } from "../workspace/chat";
import { isToolActivity, type ToolActivityItem } from "../workspace/turn-steps";
import type { OrbAgent, OrbState } from "./orb-motion";

/**
 * Voice mode's hands-free loop (DESIGN.md "Voice"), as pure helpers: what the loop wants, when
 * it may listen, what the orb and the headline show, and the caption stream it derives from the
 * thread's journal. Half duplex: it never listens while a message is in flight, a turn runs or a
 * reply is read aloud.
 */

/** Why the loop stopped by itself; each has its own headline and Try again. */
export type VoiceFailure = "no-speech" | "microphone" | "transcription" | "send";

export type VoiceLoop =
  /** Hands-free: listens whenever the conversation can take a message. */
  | { phase: "active" }
  /** A sentence was just handed to the send; listening waits until the page shows it. */
  | { phase: "handoff" }
  | { phase: "paused" }
  | { phase: "failed"; reason: VoiceFailure; text?: string };

export type VoiceEvent =
  /** The orb or Space: pause, or resume (a failure resumes too). */
  | { type: "toggle" }
  | { type: "no-speech" }
  | { type: "microphone-failed" }
  | { type: "transcription-failed" }
  /** A sentence went to the send. */
  | { type: "handoff" }
  /** The send shows on the page (in flight, failed or running), so the loop is hands-free again. */
  | { type: "settled" }
  /** A sentence arrived while nothing could take it; Try again sends it. */
  | { type: "send-unavailable"; text: string }
  | { type: "retry" }
  /** Stop interrupted the turn: hands-free again, unless paused. */
  | { type: "stop" };

export const initialVoiceLoop: VoiceLoop = { phase: "active" };

export function voiceLoop(loop: VoiceLoop, event: VoiceEvent): VoiceLoop {
  switch (event.type) {
    case "toggle":
      return loop.phase === "paused" || loop.phase === "failed"
        ? { phase: "active" }
        : { phase: "paused" };
    case "no-speech":
      return loop.phase === "active" ? { phase: "failed", reason: "no-speech" } : loop;
    case "microphone-failed":
      return loop.phase === "paused" ? loop : { phase: "failed", reason: "microphone" };
    case "transcription-failed":
      return loop.phase === "paused" ? loop : { phase: "failed", reason: "transcription" };
    case "handoff":
      return { phase: "handoff" };
    case "settled":
      return loop.phase === "handoff" ? { phase: "active" } : loop;
    case "send-unavailable":
      return { phase: "failed", reason: "send", text: event.text };
    case "retry":
      return { phase: "active" };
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
   * The owner has interacted with the page, so audio may start. A page opened straight into voice
   * mode waits for a tap first.
   */
  activated: boolean;
  /** The conversation can take a message (its stream is connected). */
  connected: boolean;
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
};

/** The conversation side of the world from the lanes' journals and the page's sends. */
export function conversationWorld(
  lanes: readonly VoiceLane[],
  deliveries: readonly { delivery: { state: "sending" | "failed" | "unconfirmed" } }[],
  page: { connected: boolean; starting: boolean; speaking: boolean; activated: boolean },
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
  if (loop.phase === "paused" || loop.phase === "failed" || world.speaking) return false;
  if (world.recorder === "listening" || world.recorder === "transcribing") return false;
  return world.starting || world.sending || (world.working && !world.replying);
}

/** Listen only when nothing else talks: hands-free, connected, idle and silent. */
export function shouldListen(loop: VoiceLoop, world: VoiceWorld) {
  return (
    loop.phase === "active" &&
    world.activated &&
    world.recorder === "idle" &&
    world.connected &&
    !world.starting &&
    !world.sending &&
    !world.undelivered &&
    !world.working &&
    !world.speaking
  );
}

/** The handoff ends once the send is visible on the page, whatever its outcome. */
export function handoffSettled(loop: VoiceLoop, world: VoiceWorld) {
  return loop.phase === "handoff" && (world.sending || world.undelivered || world.working);
}

export function voiceOrbState(loop: VoiceLoop, world: VoiceWorld): OrbState {
  if (loop.phase === "paused") return "idle";
  if (loop.phase === "failed") return loop.reason === "no-speech" ? "idle" : "error";
  if (world.recorder === "starting" || world.recorder === "listening") return "listening";
  if (world.recorder === "transcribing") return "transcribing";
  if (loop.phase === "handoff" || world.sending) return "sending";
  if (world.working || world.speaking || world.starting) return "building";
  return "idle";
}

const agentNames = { claude: "Claude", codex: "Codex", both: "Claude and Codex" } as const;

/** The one muted line under the orb: what is happening now, or what went wrong. */
export function voiceHeadline(loop: VoiceLoop, world: VoiceWorld, agent: OrbAgent) {
  const name = agentNames[agent];
  if (loop.phase === "paused") return "Paused. Tap the orb to resume";
  if (loop.phase === "failed")
    switch (loop.reason) {
      case "no-speech":
        return "I didn't catch that";
      case "microphone":
        return "The microphone is blocked. Allow it for this site, or type instead.";
      case "transcription":
        return "Couldn't write that down";
      case "send":
        return "Couldn't send that yet";
    }
  if (world.recorder === "starting" || world.recorder === "listening") return "Listening";
  if (world.recorder === "transcribing") return "Got it";
  if (loop.phase === "handoff") return "Sending";
  if (world.starting) return "Starting workspace";
  if (world.undelivered) return "Message not sent";
  if (world.sending) return "Sending";
  if (world.working) {
    if (world.replying) return name;
    return agent === "both" ? `${name} are working` : `${name} is working`;
  }
  if (world.speaking) return name;
  if (!world.connected) return "Connecting";
  if (!world.activated) return "Tap the orb to start";
  return "Listening";
}

/**
 * "Show me the app", "open the preview": a short request to see the app opens the preview
 * instead of going to the agent. Longer sentences that merely mention an app are messages.
 */
const PREVIEW_REQUEST =
  /^(?:(?:ok(?:ay)?|hey|so|now|and|please|can you|could you|can i|could i)\s+)*(?:show(?:\s+me)?|open(?:\s+up)?|let\s+me\s+see|see|view|bring\s+up|pull\s+up)\s+(?:me\s+)?(?:the\s+|my\s+|your\s+|our\s+)?(?:app|preview|site|website|page|it)(?:\s+(?:please|now|again))*$/u;

export function isPreviewRequest(text: string) {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return words.split(" ").length <= 8 && PREVIEW_REQUEST.test(words);
}

/** Reply Markdown as a spoken-style caption: no code, marks, links or list bullets. */
export function captionText(markdown: string) {
  return markdown
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ x]\]\s+)?|\d+[.)]\s+)/gm, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/\*(\S(?:.*?\S)?)\*/g, "$1")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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
  | { kind: "queued"; key: string; text: string };

/** Turns shown: the newest exchange and the one before it, for context. */
const TURN_WINDOW = 2;
/** Lines kept: about two or three reply lines and a few status rows. */
const CAPTION_LIMIT = 6;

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
  for (let back = TURN_WINDOW - 1; back >= 0; back--) {
    const turns = lanes.flatMap((lane) => {
      const turn = lane.turns.at(-1 - back);
      return turn ? [{ lane, turn }] : [];
    });
    const first = turns[0];
    if (!first) continue;
    captions.push({
      kind: "user",
      key: `user:${first.lane.agent}:${first.turn.id}`,
      text: first.turn.prompt,
    });
    const items: { at: string; caption: VoiceCaption }[] = [];
    for (const { lane, turn } of turns) {
      const agent = labelled ? lane.agent : undefined;
      for (const item of turn.items) {
        const key = `${lane.agent}:${turn.id}:${item.id}`;
        if (item.kind === "assistant_message") {
          const text = captionText(item.text);
          if (text)
            items.push({ at: item.createdAt, caption: { kind: "reply", key, text, agent } });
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

/** The app the agent exposed most recently, if any. */
export function latestExposedApp(turns: readonly ChatTurn[]) {
  for (let index = turns.length - 1; index >= 0; index--) {
    const app = turns[index]?.exposedApps?.at(-1);
    if (app) return app;
  }
  return undefined;
}

/** A turn's final reply: its last reply text, as a caption reads it. */
export function finalReply(turn: ChatTurn) {
  for (let index = turn.items.length - 1; index >= 0; index--) {
    const item = turn.items[index];
    if (item?.kind === "assistant_message") {
      const text = captionText(item.text);
      if (text) return text;
    }
  }
  return "";
}

/**
 * Which finished replies to read aloud: only turns this page watched run, each once, and only
 * when they finished cleanly. Replayed history is never read.
 */
export class ReplyWatcher {
  private readonly running = new Set<string>();
  private readonly done = new Set<string>();

  take(lanes: readonly VoiceLane[]) {
    const due: { key: string; agent: VoiceLane["agent"]; text: string }[] = [];
    for (const lane of lanes) {
      const turn = lane.turns.at(-1);
      if (!turn) continue;
      const key = `${lane.agent}:${turn.id}`;
      if (!turn.outcome) {
        this.running.add(key);
        continue;
      }
      if (!this.running.has(key) || this.done.has(key)) continue;
      this.done.add(key);
      const text = turn.outcome.status === "ready" ? finalReply(turn) : "";
      if (text) due.push({ key, agent: lane.agent, text });
    }
    return due;
  }
}
