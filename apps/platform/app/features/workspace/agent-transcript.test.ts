import { expect, test } from "bun:test";

import { createClaudeTranscript } from "@doable/agent-drivers/claude-adapter";
import { JsonValueSchema, type JsonValue } from "@doable/protocol/contracts";
import type { TranscriptItem } from "@doable/protocol/transcript";
import { z } from "zod";

import { planText } from "../voice/voice-mode";
import { stepPresentation } from "./step-presentation";
import { isPlanItem, planStates } from "./transcript-plan";
import { fileChangeLineCounts, isToolActivity, questionPrompts } from "./turn-steps";

const turn = { turnId: "1", startedAt: "2026-11-22T10:00:00.000Z" };

/** Every journaled frame through one turn's adapter, as the web does: the latest item states. */
function replay(frames: readonly JsonValue[]) {
  const adapter = createClaudeTranscript(turn);
  const items = new Map<string, TranscriptItem>();
  for (const frame of frames) for (const item of adapter.ingest(frame)) items.set(item.id, item);
  return { adapter, items: [...items.values()] };
}

const steps = (items: readonly TranscriptItem[]) =>
  items.filter((item) => isToolActivity(item) && !isPlanItem(item)).map(stepPresentation);

// What runtime/codex.mjs journals for Codex items (its tests pin the app-server side).
const use = (id: string, name: string, input: Record<string, JsonValue>) => ({
  type: "assistant",
  message: { id, content: [{ type: "tool_use", id, name, input }] },
});
const settled = (id: string, extra: Record<string, JsonValue> = {}, failed = false) => ({
  type: "user",
  message: { content: [{ type: "tool_result", tool_use_id: id, is_error: failed }] },
  ...extra,
});
const change = (kind: string, diff: string | null) => ({
  tool_use_result: { codexChange: { kind, diff } },
});

test("Codex file changes read as created, edited and deleted, with their line counts", () => {
  const { items } = replay([
    use("p:0", "Write", { file_path: "/mnt/workspace/chat/app/src/New.tsx" }),
    use("p:1", "Edit", { file_path: "/mnt/workspace/chat/app/src/App.tsx" }),
    use("p:2", "Edit", { file_path: "/mnt/workspace/chat/app/src/Old.tsx" }),
    use("p:3", "Edit", { file_path: "/mnt/workspace/chat/app/src/Bad.tsx" }),
    settled("p:0", change("add", "export const a = 1;\nexport const b = 2;\n")),
    settled("p:1", change("update", "@@ -1,1 +1,2 @@\n a\n+b\n")),
    settled("p:2", change("delete", "old\n")),
    settled("p:3", change("update", "@@ -1 +1 @@\n-a\n+b\n"), true),
  ]);
  expect(steps(items)).toEqual([
    { verb: "Created", target: "src/New.tsx" },
    { verb: "Edited", target: "src/App.tsx" },
    { verb: "Deleted", target: "src/Old.tsx" },
    { verb: "Edited", target: "src/Bad.tsx" },
  ]);
  const changes = items.flatMap((item) => (item.kind === "file_change" ? item.changes : []));
  expect(changes.map(fileChangeLineCounts)).toEqual([
    { added: 2, removed: 0 },
    { added: 1, removed: 0 },
    { added: 0, removed: 1 },
    // A failed change applied nothing.
    { added: 0, removed: 0 },
  ]);
  expect(items.map((item) => (item.kind === "file_change" ? item.status : null))).toEqual([
    "applied",
    "applied",
    "applied",
    "failed",
  ]);
});

test("Codex plans, questions, searches, images and compaction read as Claude's do", () => {
  const plan = (id: string, statuses: string[]) =>
    use(id, "TodoWrite", {
      todos: statuses.map((status, index) => ({ content: `Step ${index + 1}`, status })),
    });
  const { items, adapter } = replay([
    plan("plan:1", ["in_progress", "pending"]),
    settled("plan:1"),
    use("question:call_1", "AskUserQuestion", {
      questions: [
        {
          question: "Which style?",
          header: "Style",
          options: [{ label: "Modern" }, { label: "Rustic" }],
          multiSelect: false,
        },
      ],
    }),
    settled("question:call_1"),
    use("ws-1", "WebSearch", { query: "vite tailwind setup" }),
    settled("ws-1"),
    use("ig-1", "image_generation", { path: "/mnt/workspace/chat/codex/generated/logo.png" }),
    settled("ig-1"),
    use("compact-1", "context_compaction", {}),
    plan("plan:2", ["completed", "in_progress"]),
    settled("plan:2"),
  ]);
  const plans = planStates(items);
  expect(items.filter(isPlanItem).map((item) => planText(plans.get(item)))).toEqual([
    "Step 1 of 2: Step 1",
    "Step 2 of 2: Step 2",
  ]);
  expect(items.flatMap((item) => questionPrompts(item) ?? []).map((q) => q.question)).toEqual([
    "Which style?",
  ]);
  expect(steps(items.filter((item) => !questionPrompts(item)))).toEqual([
    { verb: "Fetched", target: "vite tailwind setup" },
    { verb: "Generated an image", target: "logo.png" },
    { verb: "Compacting the conversation", target: null },
  ]);
  // A usage limit: the runtime's rejected window, then the result Claude reports for a 429.
  adapter.ingest({
    type: "rate_limit_event",
    rate_limit_info: { status: "rejected", resetsAt: 1_900_000_000, rateLimitType: "codex:x" },
  });
  adapter.ingest({
    type: "result",
    subtype: "error",
    is_error: true,
    errors: ["You've hit your usage limit."],
    api_error_status: 429,
  });
  expect([adapter.limited, adapter.resetsAt, adapter.error]).toEqual([
    true,
    1_900_000_000,
    "You've hit your usage limit.",
  ]);
});

// Doable's recording of Claude Code 2.1.296 building its task list (TaskCreate/TaskUpdate).
test("Claude's recorded TaskCreate and TaskUpdate calls build one checklist across turns", async () => {
  const source = await Bun.file(
    new URL(
      "../../../../../packages/agent-drivers/test/fixtures/claude-2.1.296-plan.jsonl",
      import.meta.url,
    ),
  ).text();
  // Frames Claude sent; the prompt it was given and the recording's notes are not.
  const Received = z.object({ dir: z.literal("in"), frame: JsonValueSchema });
  const frames = source
    .trimEnd()
    .split("\n")
    .flatMap((line) => Received.safeParse(JSON.parse(line)).data?.frame ?? []);
  const { items } = replay(frames);
  const plans = planStates(items);
  const planned = items.filter(isPlanItem);
  expect(planned.map((item) => item.kind === "tool_call" && item.tool)).toContain("TaskUpdate");
  expect(planText(plans.get(planned.at(-1)!))).toBe(
    "Step 2 of 3: Back off and re-resolve the endpoint",
  );
  // A later turn's update moves the same list on.
  const later: TranscriptItem = {
    id: "toolu_later",
    executionId: "2",
    revision: 0,
    createdAt: "2026-11-22T10:05:00.000Z",
    turn: { turnId: "2" },
    kind: "tool_call",
    tool: "TaskUpdate",
    status: "completed",
    input: { taskId: "2", status: "completed" },
    output: "Updated task #2 status",
  };
  expect(planText(planStates([...items, later]).get(later))).toBe("Planned 3 steps");
  expect(planStates([later]).get(later)).toBeUndefined();
  // Deleting every task clears the checklist.
  const cleared = ["1", "2", "3"].map((taskId): TranscriptItem => ({
    ...later,
    id: `toolu_delete_${taskId}`,
    input: { taskId, status: "deleted" },
  }));
  expect(planStates([...items, ...cleared]).get(cleared.at(-1)!)?.steps).toEqual([]);
});
