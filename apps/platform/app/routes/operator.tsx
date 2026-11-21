import { createClaudeTranscript } from "@doable/agent-drivers/claude-adapter";
import {
  applyTranscriptEntry,
  orderTranscript,
  type TranscriptItem,
} from "@doable/protocol/transcript";
import { useMutation } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { useState } from "react";
import { z } from "zod";

const Preview = z.object({
  url: z.url({ protocol: /^https$/u, hostname: /^d3rnwe7z84c031\.cloudfront\.net$/u }),
});
const ClaudeFrame = z.object({ frame: z.json() });
const Failure = z.object({ error: z.string() });

export const Route = createFileRoute("/operator")({ component: Operator });

async function runProbe(
  fields: FormData,
  setItems: (items: TranscriptItem[]) => void,
  setPreview: (url: string) => void,
  setProgress: (label: string) => void,
) {
  setItems([]);
  setProgress("Waking the runtime");
  const adapter = createClaudeTranscript({
    turnId: crypto.randomUUID(),
    startedAt: new Date().toISOString(),
  });
  const transcript = new Map<string, TranscriptItem>();
  let seq = 0;
  function updateTranscript(updates: TranscriptItem[]) {
    if (!updates.length) return;
    for (const item of updates) applyTranscriptEntry(transcript, { item, seq: seq++ });
    setItems(orderTranscript(transcript));
  }
  const key = z.string().min(1).parse(fields.get("key"));
  const response = await fetch("/api/turn", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-doable-operator": key,
    },
    body: JSON.stringify({ prompt: fields.get("prompt") }),
  });
  if (!response.ok || !response.body) throw new Error(await response.text());

  const events = response.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream())
    .getReader();
  try {
    for (let read = await events.read(); !read.done; read = await events.read()) {
      const event = read.value;
      const data: unknown = JSON.parse(event.data);
      if (event.event === "workspace") setProgress("Workspace ready");
      if (event.event === "claude") {
        const envelope = ClaudeFrame.safeParse(data);
        if (envelope.success) updateTranscript(adapter.ingest(envelope.data.frame));
        setProgress("Building");
      }
      if (event.event === "failed") throw new Error(Failure.parse(data).error);
      if (event.event === "published") {
        const next = Preview.parse(data);
        setPreview(next.url);
        return next.url;
      }
    }
  } finally {
    updateTranscript(adapter.finish());
    await events.cancel().catch(() => {});
  }
  throw new Error("The runtime disconnected before publishing a preview");
}

function Operator() {
  const [items, setItems] = useState<TranscriptItem[]>([]);
  // Keep the last successful preview mounted even when the next attempt fails.
  const [preview, setPreview] = useState<string>();
  const [progress, setProgress] = useState("");
  const turn = useMutation({
    mutationFn: (fields: FormData) => runProbe(fields, setItems, setPreview, setProgress),
  });

  return (
    <main>
      <h1>Doable runtime check</h1>
      <form action={(fields) => turn.mutate(fields)}>
        <label>
          Operator key <input type="password" name="key" required />
        </label>
        <label>
          Prompt <textarea name="prompt" maxLength={2000} required />
        </label>
        <button type="submit" disabled={turn.isPending}>
          Run prompt
        </button>
      </form>
      <p role="status">{turn.isPending ? progress : turn.isSuccess ? "Preview published" : ""}</p>
      {turn.isError && <p role="alert">{turn.error.message}</p>}
      {items.map((item) => (
        <p key={item.id}>
          {item.kind === "assistant_message" || item.kind === "user_message"
            ? item.text
            : item.kind === "tool_call"
              ? `${item.tool}: ${item.status}`
              : item.kind === "command"
                ? item.command
                : `Files: ${item.status}`}
        </p>
      ))}
      {preview && (
        <iframe
          src={preview}
          title="App preview"
          sandbox="allow-scripts allow-same-origin"
          width="800"
          height="500"
        />
      )}
    </main>
  );
}
