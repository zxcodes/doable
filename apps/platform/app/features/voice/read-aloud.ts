import { plainMarkdown, questionText, type VoiceLane } from "./voice-mode";

/**
 * Reading replies aloud (DESIGN.md "Voice mode"), as pure parts: which sentences of a streaming
 * reply are ready to speak, which turns' replies are read, and the queue that fetches each
 * sentence's audio, plays them in order and reports busy for the whole run so the microphone never
 * hears the speaker.
 */

/** The longest text one speech request takes (the server enforces the same limit). */
export const MAX_SPEECH_CHARS = 1000;

/** Words whose period is not a sentence end ("e.g. this", "Dr. Lee", "Step 2. Run it"). */
const NOT_AN_END =
  /(?:^|[\s("'“‘])(?:e\.g|i\.e|vs|etc|cf|approx|dr|mr|mrs|ms|prof|jr|sr|u\.s|u\.k|(?:step|part|phase|option|item|no)\s+\d+)\.["'”’)\]]*$/iu;
/** Western terminators need a space after; CJK ones end a sentence where they stand. */
const SENTENCE_END = /[.!?…]["'”’)\]]*[ \t]+|[。！？][」』”’)]*\s*|\s*\n\s*/gu;

function sentenceParts(text: string) {
  const parts: string[] = [];
  let start = 0;
  for (const match of text.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length;
    const before = text.slice(start, match.index + match[0].trimEnd().length);
    // An abbreviation's period: the sentence goes on.
    if (!match[0].includes("\n") && NOT_AN_END.test(before)) continue;
    parts.push(text.slice(start, end));
    start = end;
  }
  parts.push(text.slice(start));
  return parts;
}

/** Cuts a sentence into pieces one speech request takes, at a space where it can. */
export function speechChunks(sentence: string) {
  const chunks: string[] = [];
  let rest = sentence;
  while (rest.length > MAX_SPEECH_CHARS) {
    const cut = rest.lastIndexOf(" ", MAX_SPEECH_CHARS);
    let at = cut > MAX_SPEECH_CHARS / 2 ? cut : MAX_SPEECH_CHARS;
    // Never between the halves of a surrogate pair.
    if (/[\uD800-\uDBFF]/u.test(rest.charAt(at - 1))) at -= 1;
    chunks.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

/**
 * The sentences of reply Markdown that can be spoken now, in order: code blocks skipped, links and
 * marks flattened, bare URLs dropped (their sentence's period kept), stray Markdown marks removed.
 * While the reply still streams (`finished` false) its last, unterminated sentence waits, and so
 * does a link still being written; earlier sentences never change, so a caller can count how many
 * it already spoke. A sentence may be longer than one request: see `speechChunks`.
 */
export function spokenSentences(markdown: string, finished: boolean) {
  const text = finished ? markdown : markdown.replace(/\[[^\]\n]*(?:\](?:\([^)\n]*)?)?$/u, "");
  const parts = sentenceParts(
    plainMarkdown(text)
      .replace(/\bhttps?:\/\/\S*[^\s.,!?;:)"'”’\]]/gu, " ")
      .replace(/\*\*|__|~~|`+/gu, "")
      .replace(/(^|\s)[*_]+(?=\S)|(?<=\S)[*_]+(?=\s|$)/gu, "$1"),
  );
  if (!finished) parts.pop();
  return parts
    .map((part) =>
      part
        .replace(/\s+/gu, " ")
        .replace(/\s+([.,!?;:])/gu, "$1")
        .trim(),
    )
    .filter((part) => /[\p{L}\p{N}]/u.test(part));
}

/** One sentence to speak, from one side. */
export type SpokenLine = { agent: VoiceLane["agent"]; text: string };

type Pending = {
  lines: { item: string; total: number; texts: string[] }[];
  /** The lane's newest reply is still streaming: the side keeps the floor in a race. */
  open: boolean;
};

const names = { claude: "Claude", codex: "Codex" } as const;

/**
 * Which reply sentences to read aloud, as they stream: every reply and question of a turn this
 * page saw running, sentence by sentence, each once. A finished turn found on load is history and
 * never read; a turn that did not finish cleanly keeps its unfinished last sentence to itself. In a
 * race one side's reply holds the floor until it finishes, and each reply starts with its side's
 * name.
 */
export class ReplyReader {
  private readonly watched = new Set<string>();
  private readonly muted = new Set<string>();
  /** How many sentences of each reply item were taken. */
  private readonly taken = new Map<string, number>();
  private floor: VoiceLane["agent"] | undefined;
  private caughtUp = false;

  private pending(lane: VoiceLane): Pending {
    const pending: Pending = { lines: [], open: false };
    for (const turn of lane.turns.slice(-2)) {
      const key = `${lane.agent}:${turn.id}`;
      if (!turn.outcome) this.watched.add(key);
      if (!this.watched.has(key) || this.muted.has(key)) continue;
      const ready = turn.outcome?.status === "ready";
      turn.items.forEach((item, index) => {
        const finished =
          index < turn.items.length - 1 ||
          ready ||
          (item.kind === "assistant_message" && !item.streaming);
        const question = item.kind === "assistant_message" ? undefined : questionText(item);
        if (item.kind !== "assistant_message" && !question) return;
        const texts =
          item.kind === "assistant_message"
            ? spokenSentences(item.text, finished)
            : spokenSentences(question ?? "", true);
        if (item.kind === "assistant_message" && !finished && !turn.outcome) pending.open = true;
        const itemKey = `${key}:${item.id}`;
        const done = this.taken.get(itemKey) ?? 0;
        if (texts.length > done)
          pending.lines.push({ item: itemKey, total: texts.length, texts: texts.slice(done) });
      });
    }
    return pending;
  }

  /**
   * The sentences that are ready since the last call. Call it on every journal change. The first
   * call, and the first after `catchUp`, only marks what is already there: a page that opens (or
   * reconnects) mid-turn reads from what arrives next, never the turn again from its start.
   */
  take(lanes: readonly VoiceLane[]): SpokenLine[] {
    const labelled = lanes.length > 1;
    const pending = new Map(lanes.map((lane) => [lane.agent, this.pending(lane)]));
    if (!this.caughtUp) {
      this.caughtUp = true;
      for (const side of pending.values())
        for (const line of side.lines) this.taken.set(line.item, line.total);
      return [];
    }
    const out: SpokenLine[] = [];
    const commit = (agent: VoiceLane["agent"], label: boolean) => {
      const side = pending.get(agent);
      if (!side) return;
      for (const line of side.lines) {
        this.taken.set(line.item, line.total);
        for (const text of line.texts) {
          // Labelled first, then cut, so the name never pushes a request over the limit.
          for (const chunk of speechChunks(label ? `${names[agent]}. ${text}` : text))
            out.push({ agent, text: chunk });
          label = false;
        }
      }
      side.lines = [];
    };
    for (;;) {
      if (this.floor) {
        commit(this.floor, false);
        if (pending.get(this.floor)?.open) break;
        this.floor = undefined;
      }
      const next = lanes.find((lane) => pending.get(lane.agent)?.lines.length);
      if (!next) break;
      this.floor = next.agent;
      commit(next.agent, labelled);
    }
    return out;
  }

  /** The stream came back: what it replays now is not read again. */
  catchUp() {
    this.caughtUp = false;
  }

  /** Stop, pause or End: the turns running now say nothing more. */
  hush(lanes: readonly VoiceLane[]) {
    for (const lane of lanes)
      for (const turn of lane.turns.slice(-2)) this.muted.add(`${lane.agent}:${turn.id}`);
    this.floor = undefined;
  }
}

/**
 * The speech endpoint will not speak for this page: it is not configured, or the owner's daily
 * allowance is spent. The browser's own voice reads from now on, with `notice` as the headline.
 */
export class SpeechUnavailableError extends Error {
  constructor(readonly notice: string) {
    super(notice);
  }
}
/** The browser refused to start audio without a gesture. */
export class PlaybackBlockedError extends Error {}

/** Where the queue's audio comes from and goes to; the browser's in the app, fakes in tests. */
export type SpeechVoice<Clip> = {
  /** Fetches one sentence's audio. Rejects with `SpeechUnavailableError` when not configured. */
  synthesize: (text: string, signal: AbortSignal) => Promise<Clip>;
  /** Plays a clip to its end, or until aborted. Rejects with `PlaybackBlockedError` on autoplay. */
  play: (clip: Clip, signal: AbortSignal) => Promise<void>;
  /** Whether the browser has a voice of its own. */
  hasFallback: () => boolean;
  /** Speaks with the browser's voice to the end, or until aborted. */
  speakFallback: (text: string, signal: AbortSignal) => Promise<void>;
};

/** How long one sentence's audio may take to arrive before the browser's voice says it. */
export const FETCH_TIMEOUT_MS = 15_000;
/** How long one sentence may play: a generous reading time, so stuck audio cannot block listening. */
export const playLimit = (text: string) => 8000 + text.length * 120;

export const BROWSER_VOICE_NOTICE = "Reading aloud with the browser's voice";
/** A pause after the last sentence before the microphone may open (speaker and Bluetooth tails). */
export const COOLDOWN_MS = 250;

class TimeoutError extends Error {}

function within<T>(promise: Promise<T>, ms: number, controller: AbortController) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new TimeoutError());
      }, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

type Line<Clip> = {
  text: string;
  /** Aborted when the queue is cancelled. */
  controller: AbortController;
  /** The audio fetch: also aborted when it takes too long. */
  fetch: AbortController;
  clip?: Promise<Clip>;
};

/**
 * The read-aloud queue: each sentence's audio is fetched while the one before it plays (one
 * ahead), and they play in order. It is busy from the first sentence queued until the last one
 * ends, fetches included. Cancel stops the audio and aborts every pending fetch at once. A sentence
 * whose audio fails is said by the browser's voice. Once the endpoint reports it will not speak,
 * the browser's voice reads from then on; once the browser blocks audio, it reads (and nothing is
 * fetched) until a gesture unblocks it.
 */
export class SpeechQueue<Clip> {
  busy = false;
  notice: string | undefined = undefined;
  private lines: Line<Clip>[] = [];
  private running = false;
  /** Why the endpoint will not speak for this page, once it said so. */
  private refused: string | undefined = undefined;
  private blocked = false;
  private run = new AbortController();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly voice: SpeechVoice<Clip>,
    private readonly cooldownMs = COOLDOWN_MS,
  ) {}

  /** Whether audio is blocked until a gesture: the caller primes playback on the next one. */
  get needsGesture() {
    return this.blocked;
  }

  /** A gesture let audio play again: later sentences use the natural voice. */
  unblock() {
    this.blocked = false;
  }

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };

  private update(busy: boolean, notice: string | undefined) {
    if (this.busy === busy && this.notice === notice) return;
    this.busy = busy;
    this.notice = notice;
    for (const notify of this.listeners) notify();
  }

  /** Queues sentences; busy turns on before this returns. */
  enqueue(texts: readonly string[]) {
    if (!texts.length) return;
    for (const text of texts)
      this.lines.push({ text, controller: new AbortController(), fetch: new AbortController() });
    this.update(true, this.notice);
    // While one plays, the next one's audio is fetched as soon as it is queued.
    if (this.running) this.prefetch();
    void this.pump();
  }

  /** Stops now: the playing sentence, every queued one and their fetches. */
  cancel() {
    this.run.abort();
    this.run = new AbortController();
    for (const line of this.lines) this.drop(line);
    this.lines = [];
    this.running = false;
    this.update(false, undefined);
  }

  private drop(line: Line<Clip>) {
    line.controller.abort();
    line.fetch.abort();
  }

  private prefetch() {
    if (this.refused || this.blocked) return;
    for (const line of this.lines.slice(0, 2)) {
      if (line.clip) continue;
      line.clip = this.voice.synthesize(line.text, line.fetch.signal);
      line.clip.catch(() => {});
    }
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    const { signal } = this.run;
    while (this.lines.length) {
      const line = this.lines[0];
      if (!line) break;
      this.prefetch();
      await this.say(line, signal);
      if (signal.aborted) return;
      this.lines.shift();
      if (!this.lines.length && this.cooldownMs)
        await new Promise((resolve) => setTimeout(resolve, this.cooldownMs));
      if (signal.aborted) return;
    }
    this.running = false;
    this.update(false, undefined);
  }

  private async say(line: Line<Clip>, run: AbortSignal) {
    const { controller } = line;
    if (line.clip && !this.refused && !this.blocked) {
      let clip: Clip;
      try {
        clip = await within(line.clip, FETCH_TIMEOUT_MS, line.fetch);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof SpeechUnavailableError) this.refused = error.notice;
        return this.fallback(line);
      }
      if (controller.signal.aborted) return;
      try {
        await within(this.voice.play(clip, controller.signal), playLimit(line.text), controller);
        return;
      } catch (error) {
        // Audio that stalls is skipped; audio the browser blocks is said by its own voice.
        if (!(error instanceof PlaybackBlockedError)) return;
        // A cancelled run's late rejection says nothing about the next one.
        if (run.aborted) return;
        this.blocked = true;
      }
    }
    return this.fallback(line);
  }

  private async fallback(line: Line<Clip>) {
    const { controller } = line;
    if (controller.signal.aborted || !this.voice.hasFallback()) return;
    this.update(true, this.refused ?? BROWSER_VOICE_NOTICE);
    try {
      const spoke = this.voice.speakFallback(line.text, controller.signal);
      await within(spoke, playLimit(line.text), controller);
    } catch {
      // Stuck or failed: the next sentence goes on.
    }
  }
}
