import { createClaudeTranscript } from "@doable/agent-drivers/claude-adapter";
import { ComposerUploadAttachmentSchema } from "@doable/protocol/composer-attachment";
import type { TranscriptItem } from "@doable/protocol/transcript";
import {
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
  durations: Record<string, number>;
  exposedApps?: { index: number; port: number; title: string }[];
  outcome?: { status: "ready" | "stopped" | "limited" } | { status: "failed"; text: string };
};

type ChatSnapshot = {
  connection: "loading" | "connected" | "reconnecting" | "unavailable";
  turns: ChatTurn[];
  queued: string | null;
  queuedChoice?: z.infer<typeof choice>;
};

export type ChatAction =
  | ({ action: "send" | "edit" } & ComposerSubmission)
  | { action: "remove" | "stop" };

const chatUrl = (projectId: string) => `/api/projects/${projectId}/chat`;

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

export async function postChatAction(projectId: string, action: ChatAction) {
  const body = JSON.stringify(action);
  if (new TextEncoder().encode(body).byteLength > 16_000) throw new Error("Message is too long.");
  const response = await fetch(chatUrl(projectId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  if (response.status === 204) return;
  if (response.status === 409)
    throw new Error("The conversation changed. Check the latest state and try again.");
  if (response.status === 502) {
    const message = await response.text().catch(() => "");
    if (
      message === "Could not connect GitHub to the sandbox" ||
      message === "Could not reach the local sandbox"
    ) {
      throw new Error(message);
    }
  }
  throw new Error("The sandbox did not confirm this action.");
}

const initial: ChatSnapshot = { connection: "loading", turns: [], queued: null };

function subscribeChat(client: QueryClient, projectId: string) {
  const key = ["project-chat", projectId];
  let cursor = 0;
  let current = initial;
  let turn: ChatTurn | undefined;
  let adapter: ReturnType<typeof createClaudeTranscript> | undefined;
  const items = new Map<string, TranscriptItem>();
  const durations = new Map<string, number>();
  let publishFrame = 0;
  let source: EventSource | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  function publish() {
    if (publishFrame) return;
    publishFrame = requestAnimationFrame(() => {
      publishFrame = 0;
      client.setQueryData(key, current);
    });
  }

  function apply(event: z.infer<typeof record>) {
    if (event.index <= cursor) return;
    cursor = event.index;
    if (event.kind === "queue") {
      current = { ...current, queued: event.data, queuedChoice: event.choice };
    } else if (event.kind === "message") {
      const id = String(event.index);
      turn = { ...event.data, id, startedAt: event.at, items: [], durations: {} };
      adapter = createClaudeTranscript({ turnId: id, startedAt: event.at });
      items.clear();
      durations.clear();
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
      for (const item of updates) {
        if (
          item.kind !== "assistant_message" &&
          item.kind !== "user_message" &&
          (item.status === "applied" || item.status === "completed" || item.status === "failed") &&
          !durations.has(item.id)
        ) {
          durations.set(item.id, Math.max(0, Date.parse(event.at) - Date.parse(item.createdAt)));
        }
        items.set(item.id, item);
      }
      turn = { ...turn, items: [...items.values()], durations: Object.fromEntries(durations) };
      if (event.kind === "end") {
        if (current.connection === "connected") {
          void client.invalidateQueries({ queryKey: projectQueryOptions(projectId).queryKey });
        }
        const { error, failed } = event.data;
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

  function follow() {
    const stream = new EventSource(`${chatUrl(projectId)}?after=${cursor}`);
    source = stream;
    stream.addEventListener("ready", () => {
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
      const closed = stream.readyState === EventSource.CLOSED;
      stream.close();
      current = { ...current, connection: closed ? "unavailable" : "reconnecting" };
      publish();
      // Resume reads at the last journal index. Reconnecting never repeats a POST.
      if (!closed) reconnectTimer = setTimeout(follow, 1500);
    });
  }

  client.setQueryData(key, initial);
  follow();
  return () => {
    source?.close();
    cancelAnimationFrame(publishFrame);
    clearTimeout(reconnectTimer);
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
    mutationFn: (input: ChatAction) => postChatAction(projectId, input),
    retry: false,
  });

  useEffect(() => {
    if (!starting) return subscribeChat(client, projectId);
  }, [client, projectId, starting]);
  return { ...snapshot, action };
}
