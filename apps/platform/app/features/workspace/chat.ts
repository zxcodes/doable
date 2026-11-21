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

import { projectQueryOptions } from "./queries";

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
  exposedApps?: { index: number; port: number; title: string }[];
  outcome?: { status: "ready" | "stopped" | "limited" } | { status: "failed"; text: string };
};

type ChatSnapshot = {
  /** `starting`: the sandbox is starting, so the conversation cannot be read yet. */
  connection: "loading" | "starting" | "connected" | "reconnecting" | "unavailable";
  turns: ChatTurn[];
  queued: string | null;
  queuedChoice?: z.infer<typeof choice>;
};

export type ChatAction =
  | ({ action: "send" | "edit" } & ComposerSubmission)
  | { action: "remove" | "stop" };

const chatUrl = (projectId: string) => `/api/projects/${projectId}/chat`;

/** The thread's chat actions (send, stop, queue edits); their state is the mutation's own. */
export const chatActionKey = (projectId: string) => ["project-chat-action", projectId];

export async function waitForChat(projectId: string) {
  const signal = AbortSignal.timeout(180_000);
  while (!signal.aborted) {
    const response = await fetch(chatUrl(projectId), {
      method: "HEAD",
      cache: "no-store",
      signal,
    }).catch(() => null);
    if (response?.status === 204) return;
    if (response?.status !== 202) break;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error("The workspace did not become ready. Your message was not sent.");
}

/**
 * A chat action the sandbox refused (it will never run as sent) or did not confirm (it may
 * have arrived). The owner's message shows which, with the actions that fit.
 */
export class ChatActionError extends Error {
  readonly refused: boolean;
  constructor(message: string, refused: boolean) {
    super(message);
    this.name = "ChatActionError";
    this.refused = refused;
  }
}

function safeJson(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function postChatAction(projectId: string, action: ChatAction) {
  const body = JSON.stringify(action);
  if (new TextEncoder().encode(body).byteLength > 16_000)
    throw new ChatActionError("Message is too long.", true);
  const response = await fetch(chatUrl(projectId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  }).catch(() => {
    throw new ChatActionError("The sandbox did not confirm this action.", false);
  });
  if (response.status === 204) return;
  if (response.status === 409)
    throw new ChatActionError(
      "The conversation changed. Check the latest state and try again.",
      true,
    );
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
      message === "Could not reach the local sandbox"
    ) {
      throw new ChatActionError(message, false);
    }
  }
  throw new ChatActionError("The sandbox did not confirm this action.", false);
}

const initial: ChatSnapshot = { connection: "loading", turns: [], queued: null };

const chatReadyKey = (projectId: string) => ["project-chat-ready", projectId];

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
  if ([401, 403, 404].includes(response.status))
    return { state: "unavailable", phase: null, seen: {} };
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

function subscribeChat(client: QueryClient, projectId: string) {
  const key = ["project-chat", projectId];
  let cursor = 0;
  let current = initial;
  let turn: ChatTurn | undefined;
  let adapter: ReturnType<typeof createClaudeTranscript> | undefined;
  const items = new Map<string, TranscriptItem>();
  let publishFrame = 0;
  let source: EventSource | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let lostTimer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;

  function publish() {
    if (publishFrame) return;
    publishFrame = requestAnimationFrame(() => {
      publishFrame = 0;
      client.setQueryData(key, current);
    });
  }

  function setConnection(connection: ChatSnapshot["connection"]) {
    if (current.connection === connection) return;
    current = { ...current, connection };
    publish();
  }

  function apply(event: z.infer<typeof record>) {
    if (event.index <= cursor) return;
    cursor = event.index;
    if (event.kind === "queue") {
      current = { ...current, queued: event.data, queuedChoice: event.choice };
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
        exposedApps: [...(turn.exposedApps ?? []), { index: event.index, ...event.data }],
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
                  text: error ?? adapter.error ?? "Claude ended the turn with an error.",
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
      follow();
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

  client.setQueryData(key, initial);
  follow();
  return () => {
    source?.close();
    cancelAnimationFrame(publishFrame);
    clearTimeout(retryTimer);
    clearTimeout(lostTimer);
  };
}

export function useProjectChat(projectId: string, starting: boolean) {
  const client = useQueryClient();
  const { data: snapshot } = useQuery({
    queryKey: ["project-chat", projectId],
    queryFn: skipToken,
    initialData: initial,
  });
  const action = useMutation({
    mutationKey: chatActionKey(projectId),
    mutationFn: (input: ChatAction) => postChatAction(projectId, input),
    // The transcript's turn count when the action started: a send stays pending on its bubble
    // until the journal echoes it as a new turn.
    onMutate: () => ({
      turns: client.getQueryData<ChatSnapshot>(["project-chat", projectId])?.turns.length ?? 0,
    }),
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
  const state = ready.data?.state;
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
  return { ...snapshot, connection, startup, action };
}
