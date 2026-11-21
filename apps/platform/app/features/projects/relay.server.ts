import "@tanstack/react-start/server-only";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { z } from "zod";

import { appendTurnEvent, finishTurn, previewSchema, type Turn } from "./store.server";

const frameSchema = z.object({ serverMs: z.int().nonnegative() }).catchall(z.json());
const publishedSchema = previewSchema.extend({
  serverMs: frameSchema.shape.serverMs,
  exportKey: z.string().optional(),
  gitTreeSha: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .optional(),
});
const runtimeFailureSchema = z.string().min(1).max(16_000);

export function relayTurn({
  turn,
  appOrigin,
  openRuntime,
  onPublished,
}: {
  turn: Turn;
  appOrigin: string;
  openRuntime: () => Promise<ReadableStream<Uint8Array>>;
  onPublished?: (
    publication: z.infer<typeof publishedSchema>,
  ) => Promise<{ sha: string; url: string } | void>;
}): Response {
  const encoder = new TextEncoder();
  const started = performance.now();
  let delivery: ReadableStreamDefaultController<Uint8Array> | undefined;
  let completion: Promise<void> | undefined;

  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        delivery = controller;
        completion = persist().finally(() => {
          delivery?.close();
          delivery = undefined;
        });
      },
      cancel() {
        // The HTTP consumer is gone, not the turn. Never cancel the AgentCore reader here.
        delivery = undefined;
        return completion;
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: 1024 * 1024 }),
  );

  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Doable-Turn-Id": turn.id,
    },
  });

  function forward(index: number, event: string, data: z.infer<typeof frameSchema>) {
    if (!delivery) return;
    const chunk = encoder.encode(
      `id: ${index}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
    );
    if ((delivery.desiredSize ?? 0) < chunk.byteLength) {
      delivery.error(new Error("Live delivery fell behind; reload to replay the saved turn"));
      delivery = undefined;
      return;
    }
    delivery.enqueue(chunk);
  }

  async function persist() {
    const { ownerId, projectId, id } = turn;
    let index = 0;
    let failure = "The runtime stream ended before the turn finished.";
    try {
      const stream = await openRuntime();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      const frames = stream
        .pipeThrough(
          new TransformStream<Uint8Array, string>({
            transform(chunk, controller) {
              controller.enqueue(decoder.decode(chunk, { stream: true }));
            },
            flush(controller) {
              controller.enqueue(decoder.decode());
            },
          }),
        )
        .pipeThrough(new EventSourceParserStream({ maxBufferSize: 256 * 1024 }));
      const reader = frames.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const { event } = value;
          const data = frameSchema.parse(JSON.parse(value.data));
          if (event === "published") {
            const publication = publishedSchema.parse(data);
            if (new URL(publication.url).origin === appOrigin)
              throw new Error("Preview shares the application origin");
            const terminal = { ...publication };
            delete terminal.exportKey;
            delete terminal.gitTreeSha;
            let githubCommit: { sha: string; url: string } | undefined;
            if (onPublished) {
              try {
                const commit = await onPublished(publication);
                if (commit) githubCommit = commit;
              } catch (error) {
                console.error("Doable GitHub publication failed", { turnId: id, error });
              }
            }
            const saved = await finishTurn(
              ownerId,
              projectId,
              id,
              { status: "published", preview: previewSchema.parse(publication), githubCommit },
              { index, event, data: terminal },
            );
            if (!saved) throw new Error("Published turn is no longer active");
            forward(index, event, frameSchema.parse(terminal));
            return;
          }
          if (event === "failed") {
            const error = runtimeFailureSchema.parse(data.error);
            if (
              !(await finishTurn(
                ownerId,
                projectId,
                id,
                { status: "failed", error },
                { index, event, data },
              ))
            ) {
              throw new Error("Failed turn is no longer active");
            }
            forward(index, event, data);
            return;
          }
          if (
            event !== "accepted" &&
            event !== "workspace" &&
            event !== "claude" &&
            event !== "repairing" &&
            event !== "build-output" &&
            event !== "changes"
          ) {
            throw new Error("Unexpected runtime event");
          }
          if (!(await appendTurnEvent(ownerId, projectId, id, { index, event, data }))) {
            throw new Error("Turn is no longer active");
          }
          forward(index++, event, data);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    } catch (error) {
      console.error("Doable turn relay interrupted", { turnId: id, error });
      failure = "The runtime connection was interrupted before the turn finished.";
    }

    const data = { serverMs: Math.round(performance.now() - started), error: failure };
    try {
      if (
        await finishTurn(
          ownerId,
          projectId,
          id,
          { status: "failed", error: failure },
          { index, event: "failed", data },
        )
      ) {
        forward(index, "failed", data);
      }
    } catch (error) {
      console.error("Doable could not persist the terminal turn state", { turnId: id, error });
    }
    // Do not emit a synthetic frame unless its state was durably recorded.
  }
}
