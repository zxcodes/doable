import { createClaudeTranscript } from "@doable/agent-drivers/claude-adapter";
import type { TranscriptItem } from "@doable/protocol/transcript";
import type { QueryClient } from "@tanstack/react-query";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { z } from "zod";

import { createWorkspaceProject } from "../projects/projects.functions";
import type { TurnView } from "./model";
import { projectQueryOptions, projectsQueryOptions, turnsQueryOptions } from "./queries";

const claudeEvent = z.object({ frame: z.json() });

export async function sendPrompt(
  client: QueryClient,
  input: { projectId?: string; prompt: string },
  onProject: (id: string) => void,
) {
  const prompt = input.prompt.trim();
  if (!prompt || new TextEncoder().encode(JSON.stringify({ prompt })).byteLength > 16_000)
    throw new Error("Describe a change in 1–16,000 bytes");

  const projectId =
    input.projectId ?? (await createWorkspaceProject({ data: { title: prompt.slice(0, 80) } })).id;
  if (!input.projectId) onProject(projectId);
  const turnsKey = turnsQueryOptions(projectId).queryKey;
  const projectKey = projectQueryOptions(projectId).queryKey;
  const projectsKey = projectsQueryOptions().queryKey;

  const response = await fetch(`/api/projects/${projectId}/turns`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ prompt }),
  });
  if (!response.ok) throw new Error(await response.text());
  const turnId = z.uuid().parse(response.headers.get("X-Doable-Turn-Id"));
  if (!response.body) throw new Error("The turn started without a stream; reopen to recover it");

  const startedAt = new Date().toISOString();
  const transcript = createClaudeTranscript({ turnId, startedAt });
  const items = new Map<string, TranscriptItem>();
  let terminal = false;
  function showTurn() {
    client.setQueryData(turnsKey, (turns): TurnView[] | undefined => {
      const savedTurn = turns?.find(({ id }) => id === turnId);
      if (savedTurn && savedTurn.status !== "running") return turns;
      return [
        ...(turns?.filter(({ id }) => id !== turnId) ?? []),
        {
          id: turnId,
          prompt,
          startedAt: savedTurn?.startedAt ?? startedAt,
          status: "running",
          items: [...items.values()],
        },
      ];
    });
  }

  const reader = response.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream({ maxBufferSize: 256 * 1024 }))
    .getReader();
  try {
    await client.cancelQueries({ queryKey: turnsKey });
    showTurn();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.event === "claude") {
        const { frame } = claudeEvent.parse(JSON.parse(value.data));
        const updates = transcript.ingest(frame);
        for (const item of updates) items.set(item.id, item);
        if (updates.length) showTurn();
      } else if (value.event === "published" || value.event === "failed") {
        terminal = true;
        break;
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
    void client.invalidateQueries({ queryKey: projectKey });
    void client.invalidateQueries({ queryKey: projectsKey, exact: true });
  }
  if (!terminal)
    throw new Error("The live connection ended. Reopen the project to recover the turn.");
  return projectId;
}
