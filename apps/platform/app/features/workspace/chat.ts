import { createClaudeTranscript } from "@doable/agent-drivers/claude-adapter";
import { ComposerUploadAttachmentSchema } from "@doable/protocol/composer-attachment";
import type { TranscriptItem } from "@doable/protocol/transcript";
import {
  queryOptions,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { z } from "zod";

import { projectQueryOptions, reviewerAllowanceQueryOptions } from "./queries";
import { workbenchQueries } from "./workbench.queries";

const base = { index: z.int().positive(), at: z.iso.datetime() };
const choice = z.object({
  model: z.string().optional(),
  effort: z.string().optional(),
  attachments: z.array(ComposerUploadAttachmentSchema).optional(),
});
export const composerSubmission = choice.extend({ prompt: z.string() });
export type ComposerSubmission = z.infer<typeof composerSubmission>;

const record = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("message"), data: composerSubmission }),
  z.object({
    ...base,
    kind: z.literal("queue"),
    data: z.string().nullable(),
    choice: choice.optional(),
  }),
  z.object({ ...base, kind: z.literal("frame"), data: z.json() }),
  z.object({
    ...base,
    kind: z.literal("exposed-app"),
    data: z.object({ port: z.literal(5173), title: z.string().trim().min(1) }),
  }),
  z.object({
    ...base,
    kind: z.literal("preview-error"),
    data: z.object({ summary: z.string().trim().min(1), tail: z.string() }),
  }),
  z.object({ ...base, kind: z.literal("preview-error-cleared"), data: z.object({}) }),
  z.object({
    ...base,
    kind: z.literal("end"),
    data: z.object({ failed: z.boolean().optional(), error: z.string().optional() }),
  }),
]);

export type ChatTurn = ComposerSubmission & {
  id: string;
  startedAt: string;
  items: TranscriptItem[];
  /** When the turn's end was recorded. */
  endedAt?: string;
  /** `live`: recorded after the journal replay, while this page watched the turn. */
  exposedApps?: { index: number; port: number; title: string; live: boolean }[];
  outcome?: { status: "ready" | "stopped" | "limited" } | { status: "failed"; text: string };
};

/** A dev-server error the runtime saw while no turn ran, until the app recovers or a turn starts. */
export type PreviewError = { index: number; summary: string; tail: string };

/** "Fix it": the error and the end of the terminal log, sent as a normal message. */
export function previewFixPrompt({ summary, tail }: PreviewError) {
  // A fence longer than any backtick run in the log keeps the log inside it.
  const fence = "`".repeat(
    Math.max(3, ...Array.from(tail.matchAll(/`+/gu), ([run]) => run.length + 1)),
  );
  return `Fix this error from the dev server:\n\n${summary}\n\n${fence}text\n${tail}\n${fence}`;
}

type ChatSnapshot = {
  /** `starting`: the sandbox is starting, so the conversation cannot be read yet. */
  connection: "loading" | "starting" | "connected" | "reconnecting" | "unavailable";
  turns: ChatTurn[];
  queued: string | null;
  queuedChoice?: z.infer<typeof choice>;
  previewError: PreviewError | null;
};

export type ChatAction =
  | ({ action: "send" | "edit" } & ComposerSubmission)
  | { action: "remove" | "stop" };

const chatUrl = (projectId: string) => `/api/projects/${projectId}/chat`;

/** The thread's chat actions (send, stop, queue edits); their state is the mutation's own. */
export const chatActionKey = (projectId: string) => ["project-chat-action", projectId];

/** A new thread's first message, delivered once its sandbox answers (send.ts). */
export const openingKey = ["opening-message"];

const chatKey = (projectId: string) => ["project-chat", projectId];

/** The thread's latest journal snapshot in the cache, read outside a render. */
export function readChatSnapshot(client: QueryClient, projectId: string) {
  return client.getQueryData<ChatSnapshot>(chatKey(projectId));
}

/**
 * The relay answers 503 with `x-doable-sandbox: busy` when every sandbox slot holds another
 * app's turn. HEAD answers carry no body, so the browser keeps the copy.
 */
export const sandboxBusy = "Every sandbox is busy with another app. Try again when one finishes.";
const isBusy = (response: Response | null) =>
  response?.status === 503 && response.headers.get("x-doable-sandbox") === "busy";

/**
 * A reviewer account over a limit: 429 with `x-doable-reviewer-limit: apps` (another of their
 * apps holds their one sandbox) or `turns` (today's messages are spent). The body is the sentence;
 * HEAD answers carry none, so the browser keeps the copy for `apps`.
 */
export const reviewerAppLimit =
  "Reviewer limit reached: one app runs at a time. Stop the turn in your other app or wait for it to finish, then try again.";
const reviewerLimit = (response: Response | null) =>
  response?.status === 429 ? response.headers.get("x-doable-reviewer-limit") : null;

/** The readiness probe found every sandbox slot busy; it backs off and starts again. */
class SandboxBusyError extends Error {
  constructor(message = sandboxBusy) {
    super(message);
    this.name = "SandboxBusyError";
  }
}

/**
 * `cancel` aborts the wait, as when Keep this one drops this side of a race. `retry`: the owner
 * asked again, so the first probe (`x-doable-retry: 1`) starts the sandbox even inside the
 * window that reports an earlier busy start.
 */
export async function waitForChat(projectId: string, cancel?: AbortSignal, retry = false) {
  const signal = AbortSignal.any([AbortSignal.timeout(180_000), ...(cancel ? [cancel] : [])]);
  let headers: Record<string, string> = retry ? { "x-doable-retry": "1" } : {};
  while (!signal.aborted) {
    const response = await fetch(chatUrl(projectId), {
      method: "HEAD",
      cache: "no-store",
      headers,
      signal,
    }).catch(() => null);
    headers = {};
    if (response?.status === 204) return;
    if (response?.status === 410)
      throw new Error("This app was archived. Your message was not sent.");
    // Every slot is busy: stop waiting now rather than at the timeout.
    if (isBusy(response)) throw new Error(`${sandboxBusy} Your message was not sent.`);
    if (reviewerLimit(response)) throw new Error(`${reviewerAppLimit} Your message was not sent.`);
    if (response?.status !== 202) break;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  if (cancel?.aborted) throw new Error("Your message was not sent.");
  throw new Error("The workspace did not become ready. Your message was not sent.");
}

/**
 * A chat action the sandbox refused (it will never run as sent) or did not confirm (it may
 * have arrived). The owner's message shows which, with the actions that fit.
 */
export class ChatActionError extends Error {
  readonly refused: boolean;
  /** The agent's connection needs the owner (Codex without a usable ChatGPT sign-in). */
  readonly connect: boolean;
  /** The runtime's own 409: the conversation moved on (a queued prompt already started). */
  readonly movedOn: boolean;
  constructor(message: string, refused: boolean, connect = false, movedOn = false) {
    super(message);
    this.name = "ChatActionError";
    this.refused = refused;
    this.connect = connect;
    this.movedOn = movedOn;
  }
}

function safeJson(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function postChatAction(projectId: string, action: ChatAction, signal?: AbortSignal) {
  const body = JSON.stringify(action);
  if (new TextEncoder().encode(body).byteLength > 16_000)
    throw new ChatActionError("Message is too long.", true);
  const response = await fetch(chatUrl(projectId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal,
  }).catch(() => {
    throw new ChatActionError("The sandbox did not confirm this action.", false);
  });
  if (response.status === 204) return;
  // Not sent, and worth retrying once a sandbox frees up.
  if (isBusy(response)) throw new ChatActionError(sandboxBusy, false);
  // A reviewer limit: today's turns are spent (refused), or another app holds their sandbox.
  const limit = reviewerLimit(response);
  if (limit) {
    const text = (await response.text().catch(() => "")).trim();
    throw new ChatActionError(text || reviewerAppLimit, limit === "turns");
  }
  if (response.status === 409) {
    // The relay names a refusal of its own (Codex needs ChatGPT connected again, Claude refused
    // the owner's token, an archived app); the runtime's bare 409 is a conversation that moved on.
    const text = (await response.text().catch(() => "")).trim();
    if (text)
      throw new ChatActionError(text, true, /\b(?:Codex|ChatGPT|Claude Code)\b/u.test(text));
    throw new ChatActionError(
      "The conversation changed. Check the latest state and try again.",
      true,
      false,
      true,
    );
  }
  if (response.status === 400) {
    const text = await response.text().catch(() => "");
    // Upload problems answer `{ error }`; other refusals are one plain sentence.
    const upload = z
      .object({ error: z.string().min(1) })
      .safeParse(z.json().safeParse(safeJson(text)).data);
    throw new ChatActionError(
      upload.data?.error ?? (text || "The sandbox refused this action."),
      true,
    );
  }
  if (response.status === 502) {
    const message = await response.text().catch(() => "");
    if (
      message === "Could not connect GitHub to the sandbox" ||
      message === "Could not reach the sandbox"
    ) {
      throw new ChatActionError(message, false);
    }
  }
  throw new ChatActionError("The sandbox did not confirm this action.", false);
}

const sentAction = composerSubmission.extend({ action: z.literal("send") });
const openingAction = z.object({ projectId: z.string(), submission: composerSubmission });
const startedAt = z.object({ turns: z.int().nonnegative() });

type ActionState = { status: string; variables: unknown; context: unknown };

/**
 * Whether the journal has answered a settled chat action, so nothing about it is still owed: a
 * send once it shows as a turn (or the queue), a failed send whose message the journal recorded
 * anyway, and every finished stop or queue edit (their error is the observer's own).
 */
export function chatActionAnswered(
  { status, variables, context }: ActionState,
  { turns, queued }: Pick<ChatSnapshot, "turns" | "queued">,
) {
  if (status === "pending" || status === "idle") return false;
  const input = sentAction.safeParse(variables).data;
  if (!input) return true;
  const later = turns.slice(startedAt.safeParse(context).data?.turns ?? 0);
  return status === "success"
    ? later.length > 0 || queued !== null
    : later.some((turn) => turn.prompt === input.prompt);
}

/**
 * The thread's first message while it is still owed a bubble: being delivered, failed, or
 * delivered and not yet a turn. One delivered before `since` (when an earlier page for the app
 * was left) is a replay of an old success, returning to the app, and gets none.
 */
export function owedOpening<
  Opening extends Omit<ActionState, "context"> & { deliveredAt?: number; since: number },
>(opening: Opening | undefined, turns: readonly ChatTurn[]) {
  if (!opening || opening.status === "idle" || openingAnswered(opening, turns)) return undefined;
  if (opening.status === "success" && (opening.deliveredAt ?? 0) < opening.since) return undefined;
  return opening;
}

/** Whether the thread's journal has answered its first message: it holds a turn, or that one. */
export function openingAnswered(
  { status, variables }: Omit<ActionState, "context">,
  turns: readonly ChatTurn[],
) {
  const input = openingAction.safeParse(variables).data;
  if (!input || status === "pending" || !turns.length) return false;
  return status === "success" || turns.some((turn) => turn.prompt === input.submission.prompt);
}

/**
 * Forgets the chat actions and first message the journal has answered. A send's mutation is
 * kept (gcTime Infinity) until then, so a failed message stays on its bubble until it is
 * retried, discarded or recorded, whatever ran after it.
 */
function forgetAnswered(client: QueryClient, projectId: string, snapshot: ChatSnapshot) {
  const cache = client.getMutationCache();
  for (const mutation of cache.findAll({ mutationKey: chatActionKey(projectId), exact: true }))
    if (chatActionAnswered(mutation.state, snapshot)) cache.remove(mutation);
  for (const mutation of cache.findAll({ mutationKey: openingKey, exact: true }))
    if (
      openingAction.safeParse(mutation.state.variables).data?.projectId === projectId &&
      openingAnswered(mutation.state, snapshot.turns)
    )
      cache.remove(mutation);
}

const initial: ChatSnapshot = {
  connection: "loading",
  turns: [],
  queued: null,
  previewError: null,
};

export const chatReadyKey = (projectId: string) => ["project-chat-ready", projectId];

/** The sandbox start phases, in order, that the HEAD probe names in `x-doable-phase`. */
export const chatStartPhases = ["reserving", "loading", "starting"] as const;
const startPhase = z.enum(chatStartPhases);
export type ChatStartPhase = z.infer<typeof startPhase>;

type ChatReadiness = {
  state: "ready" | "starting" | "unavailable";
  /** The phase the server last reported for this start; null when it names none. */
  phase: ChatStartPhase | null;
  /** When this client first observed each phase of the current start, and its readiness. */
  seen: Partial<Record<ChatStartPhase | "ready", number>>;
};

/**
 * Whether the thread's sandbox can serve its conversation. A stopped sandbox answers HEAD with
 * 202 while it starts, naming its phase; the stream opens only once it answers 204. Each answer
 * extends the start's history, so a phase is timed from the first answer that reported it.
 */
async function probeChat(
  projectId: string,
  signal: AbortSignal,
  previous: ChatReadiness | undefined,
): Promise<ChatReadiness> {
  const response = await fetch(chatUrl(projectId), { method: "HEAD", cache: "no-store", signal });
  const now = Date.now();
  const starting = previous?.state === "starting";
  if (response.status === 204) {
    if (previous?.state === "ready") return previous;
    const seen = starting ? { ...previous.seen, ready: now } : {};
    return { state: "ready", phase: null, seen };
  }
  if (response.status === 202) {
    const reported = startPhase.safeParse(response.headers.get("x-doable-phase")).data;
    const phase = reported ?? (starting ? previous.phase : null);
    const seen = starting ? previous.seen : {};
    return {
      state: "starting",
      phase,
      seen: phase && seen[phase] === undefined ? { ...seen, [phase]: now } : seen,
    };
  }
  // 410: an archived race side, which never starts again.
  if ([401, 403, 404, 410].includes(response.status))
    return { state: "unavailable", phase: null, seen: {} };
  // The probe retries with backoff, and starts the sandbox again once a slot frees up.
  if (isBusy(response)) throw new SandboxBusyError();
  // A reviewer's other app holds their sandbox: the same back-off, until it sleeps or finishes.
  if (reviewerLimit(response)) throw new SandboxBusyError(reviewerAppLimit);
  throw new Error("The sandbox did not answer.");
}

const chatReadyQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: chatReadyKey(projectId),
    queryFn: ({ signal, client, queryKey }) =>
      probeChat(projectId, signal, client.getQueryData<ChatReadiness>(queryKey)),
    retry: false,
  });

export type ChatStartup = Pick<ChatReadiness, "phase" | "seen"> & { ready: boolean };

function startupOf(readiness: ChatReadiness): ChatStartup {
  return { phase: readiness.phase, seen: readiness.seen, ready: readiness.state === "ready" };
}

/** The sandbox start the thread's readiness probe has observed, read from its cache. */
export function useChatStartup(projectId: string | undefined) {
  return useQuery({
    ...chatReadyQueryOptions(projectId ?? ""),
    enabled: false,
    select: startupOf,
  }).data;
}

/** Report the stream as lost only after it has been down for the whole grace. */
const STREAM_LOST_AFTER_MS = 5_000;
/** How long a hidden page keeps its stream (and so its sandbox) open. */
const HIDDEN_PAUSE_MS = 60_000;

function subscribeChat(client: QueryClient, projectId: string) {
  const key = chatKey(projectId);
  let cursor = 0;
  let current = initial;
  let turn: ChatTurn | undefined;
  let adapter: ReturnType<typeof createClaudeTranscript> | undefined;
  const items = new Map<string, TranscriptItem>();
  let publishFrame = 0;
  let source: EventSource | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let lostTimer: ReturnType<typeof setTimeout> | undefined;
  let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
  /** The page stayed hidden, so the stream is closed on purpose and the sandbox may idle out. */
  let paused = false;
  let attempts = 0;

  function publish() {
    if (publishFrame) return;
    publishFrame = requestAnimationFrame(() => {
      publishFrame = 0;
      client.setQueryData(key, current);
      forgetAnswered(client, projectId, current);
    });
  }

  // The header's running dot and the transcript's app cards read the cached preview while the
  // stage (its only poller) is closed; journal records that can change it refresh it once.
  function refreshPreview() {
    void client
      .fetchQuery({ ...workbenchQueries.preview(projectId), staleTime: 0 })
      .catch(() => undefined);
  }

  function setConnection(connection: ChatSnapshot["connection"]) {
    if (current.connection === connection) return;
    current = { ...current, connection };
    publish();
  }

  function apply(event: z.infer<typeof record>) {
    if (event.index <= cursor) return;
    cursor = event.index;
    if (
      current.connection === "connected" &&
      ["exposed-app", "preview-error", "preview-error-cleared", "end"].includes(event.kind)
    )
      refreshPreview();
    if (event.kind === "queue") {
      current = { ...current, queued: event.data, queuedChoice: event.choice };
    } else if (event.kind === "preview-error") {
      current = { ...current, previewError: { index: event.index, ...event.data } };
    } else if (event.kind === "preview-error-cleared") {
      current = { ...current, previewError: null };
    } else if (event.kind === "message") {
      const id = String(event.index);
      turn = { ...event.data, id, startedAt: event.at, items: [] };
      adapter = createClaudeTranscript({ turnId: id, startedAt: event.at });
      items.clear();
      current = { ...current, turns: [...current.turns, turn] };
    } else if (event.kind === "exposed-app") {
      if (!turn) return;
      turn = {
        ...turn,
        exposedApps: [
          ...(turn.exposedApps ?? []),
          { index: event.index, ...event.data, live: current.connection === "connected" },
        ],
      };
      current = { ...current, turns: [...current.turns.slice(0, -1), turn] };
    } else if (turn && adapter && !turn.outcome) {
      const updates =
        event.kind === "frame" ? adapter.ingest(event.data, event.at) : adapter.finish();
      if (!updates.length && event.kind === "frame") return;
      for (const item of updates) items.set(item.id, item);
      turn = { ...turn, items: [...items.values()] };
      if (event.kind === "end") {
        if (current.connection === "connected") {
          void client.invalidateQueries({ queryKey: projectQueryOptions(projectId).queryKey });
        }
        const { error, failed } = event.data;
        turn.endedAt = event.at;
        turn.outcome = adapter.interrupted
          ? { status: "stopped" }
          : adapter.limited && failed && !error
            ? { status: "limited" }
            : error || failed
              ? {
                  status: "failed",
                  text: error ?? adapter.error ?? "The agent ended the turn with an error.",
                }
              : { status: "ready" };
      }
      current = { ...current, turns: [...current.turns.slice(0, -1), turn] };
    }
    if (current.connection === "connected") publish();
  }

  function retry(delay: number) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (!paused) follow();
    }, delay);
  }

  function armLost() {
    if (lostTimer !== undefined) return;
    lostTimer = setTimeout(() => {
      lostTimer = undefined;
      // Opening, or a brief drop, stays quiet until it has taken the whole grace.
      if (current.connection !== "connected" || source?.readyState !== EventSource.OPEN)
        setConnection("reconnecting");
    }, STREAM_LOST_AFTER_MS);
  }

  function follow() {
    const stream = new EventSource(`${chatUrl(projectId)}?after=${cursor}`);
    source = stream;
    stream.addEventListener("ready", () => {
      attempts = 0;
      clearTimeout(lostTimer);
      lostTimer = undefined;
      if (current.connection === "reconnecting") {
        void client.invalidateQueries({ queryKey: projectQueryOptions(projectId).queryKey });
      }
      // Records replayed before this one may have started or stopped the app.
      if (current.previewError || current.turns.some((entry) => entry.exposedApps?.length))
        refreshPreview();
      current = { ...current, connection: "connected" };
      publish();
    });
    stream.addEventListener("message", (event: MessageEvent<string>) => {
      const parsed = record.safeParse(JSON.parse(event.data));
      if (parsed.success) apply(parsed.data);
    });
    stream.addEventListener("error", () => {
      if (source !== stream) return;
      const closed = stream.readyState === EventSource.CLOSED;
      stream.close();
      source = undefined;
      armLost();
      // Resume reads at the last journal index. Reconnecting never repeats a POST. A closed
      // stream (the sandbox stopped, or the request failed) retries with backoff and checks
      // readiness again: a stopped sandbox reads as starting until it answers.
      if (closed) {
        void client.invalidateQueries({ queryKey: chatReadyKey(projectId) });
        retry(Math.min(30_000, 500 * 2 ** Math.min(attempts++, 6)));
      } else retry(1500);
    });
  }

  // A hidden page closes its stream on purpose, which is not a lost connection.
  // An open stream keeps the sandbox awake, so a background tab must not pin a sandbox slot;
  // after a short grace (quick tab switches keep it) the stream closes until the page is shown.
  function pause() {
    hiddenTimer = undefined;
    paused = true;
    source?.close();
    source = undefined;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    clearTimeout(lostTimer);
    lostTimer = undefined;
  }
  function onVisibility() {
    if (document.visibilityState === "hidden") {
      hiddenTimer ??= setTimeout(pause, HIDDEN_PAUSE_MS);
      return;
    }
    clearTimeout(hiddenTimer);
    hiddenTimer = undefined;
    if (!paused) return;
    paused = false;
    // Wake the sandbox: a stopped one reads as starting again until it answers.
    void client.invalidateQueries({ queryKey: chatReadyKey(projectId) });
    follow();
  }
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pageshow", onVisibility);

  client.setQueryData(key, initial);
  follow();
  onVisibility();
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pageshow", onVisibility);
    source?.close();
    cancelAnimationFrame(publishFrame);
    clearTimeout(retryTimer);
    clearTimeout(lostTimer);
    clearTimeout(hiddenTimer);
  };
}

export function useProjectChat(projectId: string, starting: boolean) {
  const client = useQueryClient();
  const { data: snapshot } = useQuery({
    queryKey: chatKey(projectId),
    queryFn: skipToken,
    initialData: initial,
  });
  const action = useMutation({
    mutationKey: chatActionKey(projectId),
    mutationFn: (input: ChatAction) => postChatAction(projectId, input),
    // A reviewer's turns left today, shown in the account menu.
    onSettled: () =>
      client.invalidateQueries({ queryKey: reviewerAllowanceQueryOptions().queryKey }),
    // The transcript's turn count when the action started: a send stays pending on its bubble
    // until the journal echoes it as a new turn.
    onMutate: () => ({
      turns: client.getQueryData<ChatSnapshot>(chatKey(projectId))?.turns.length ?? 0,
    }),
    // Kept until the journal answers it (forgetAnswered), retried or discarded: a failed send
    // stays on its bubble whatever runs after it.
    gcTime: Infinity,
    retry: false,
  });

  // It also runs while the project reports starting, so the start's phases are observed.
  const ready = useQuery({
    ...chatReadyQueryOptions(projectId),
    refetchInterval: (query) =>
      query.state.status === "error"
        ? Math.min(30_000, 500 * 2 ** Math.min(query.state.errorUpdateCount, 6))
        : query.state.data?.state === "starting"
          ? 1500
          : false,
  });
  // A busy answer ends this start: the page stops showing it until a probe starts it again.
  const busy = ready.error instanceof SandboxBusyError;
  const state = busy ? undefined : ready.data?.state;
  const open = !starting && state === "ready";
  useEffect(() => {
    if (open) return subscribeChat(client, projectId);
  }, [client, projectId, open]);
  const connection: ChatSnapshot["connection"] =
    starting || open
      ? (snapshot ?? initial).connection
      : state === "starting" || state === "unavailable"
        ? state
        : ready.isError
          ? "reconnecting"
          : "loading";
  const startup = ready.data && state !== "unavailable" ? startupOf(ready.data) : undefined;
  return { ...snapshot, connection, startup, busy, action };
}
