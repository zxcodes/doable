import { expect, test } from "bun:test";

import { createClaudeTranscript } from "@doable/agent-drivers/claude-adapter";
import { JsonValueSchema, type JsonValue } from "@doable/protocol/contracts";

async function recordedFrames(name: string) {
  const source = await Bun.file(new URL(`./fixtures/${name}.jsonl`, import.meta.url)).text();
  return source
    .trimEnd()
    .split("\n")
    .map((line) => JsonValueSchema.parse(JSON.parse(line)));
}

const turn = {
  turnId: "c81a2b47-7107-4720-88be-6d2e92b03015",
  startedAt: "2026-11-21T06:00:00.000Z",
};

// These are the text frames from the spike's second.jsonl, including the final
// assistant snapshot for block 1 (block 0 was private thinking).
test("revises streamed text in place before the Claude result", async () => {
  const adapter = createClaudeTranscript(turn);
  const [start, block, delta, nextDelta, assistant, result] = await recordedFrames("spike-text");

  expect(adapter.ingest(start ?? null)).toEqual([]);
  const [open] = adapter.ingest(block ?? null);
  expect(open).toMatchObject({ kind: "assistant_message", text: "", streaming: true });
  const identity = { id: open?.id, turn: { turnId: turn.turnId }, executionId: turn.turnId };
  expect(adapter.ingest(delta ?? null)).toMatchObject([
    { ...identity, text: "Copper", streaming: true, revision: 1 },
  ]);
  expect(adapter.ingest(nextDelta ?? null)).toMatchObject([
    { ...identity, text: "Copper Comet 73", streaming: true, revision: 2 },
  ]);
  expect(adapter.ingest(assistant ?? null)).toMatchObject([
    { ...identity, text: "Copper Comet 73", streaming: false, revision: 3 },
  ]);
  expect(adapter.ingest(result ?? null)).toEqual([]);
});

// These are the Read tool blocks from the spike's first.jsonl. The provider's
// `user` envelope contains tool output, not a new prompt.
test("settles a recorded tool call in place", async () => {
  const adapter = createClaudeTranscript(turn);
  const [call, result] = await recordedFrames("spike-tool");
  const [open] = adapter.ingest(call ?? null);
  expect(open).toMatchObject({ kind: "tool_call", tool: "Read", status: "running", revision: 0 });
  const [closed] = adapter.ingest(result ?? null);
  expect(closed).toMatchObject({
    id: open?.id,
    kind: "tool_call",
    status: "completed",
    revision: 1,
  });
  expect(closed?.kind === "tool_call" ? closed.output : null).toMatch(/Unedited Vite template/);
  expect(adapter.finish()).toEqual([]);
});

// Constructed from Claude Code 2.1.330's settlement for a Read of an attached image, after the
// runtime journal drops the base64 (runtime/frames.mjs). It must settle the call, not fail it.
test("settles an image Read whose result carries only an image block", () => {
  const adapter = createClaudeTranscript(turn);
  const [open] = adapter.ingest({
    type: "assistant",
    message: {
      id: "msg_image",
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "toolu_image",
          name: "Read",
          input: { file_path: "/mnt/workspace/chat/attachments/a/b.png" },
        },
      ],
    },
    parent_tool_use_id: null,
  });
  expect(open).toMatchObject({ kind: "tool_call", tool: "Read", status: "running" });
  const sources: JsonValue[] = [
    { type: "omitted" },
    { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" },
  ];
  for (const source of sources) {
    const [closed] = adapter.ingest({
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_image", content: [{ type: "image", source }] },
        ],
      },
      parent_tool_use_id: null,
    });
    expect(closed).toMatchObject({ id: "toolu_image", status: "completed", output: "1 image" });
  }
  expect(adapter.finish()).toEqual([]);
});
