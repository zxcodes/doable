import type { TranscriptItem } from "@doable/protocol/transcript";
import { z } from "zod";

export type TranscriptPlan = {
  steps: { id: string; text: string; status: "pending" | "in_progress" | "completed" }[];
};

type ToolCall = Extract<TranscriptItem, { kind: "tool_call" }>;

// Claude's TodoWrite, and Codex's turn/plan/updated, which the runtime journals as TodoWrite:
// each call is the whole checklist.
const TodoWriteSchema = z.object({
  todos: z.array(
    z.object({
      content: z.string().min(1),
      status: z.enum(["pending", "in_progress", "completed"]),
    }),
  ),
});
// A recording of Claude 2.1.296 (packages/agent-drivers/test/fixtures/claude-2.1.296-plan.jsonl):
// TaskCreate/TaskUpdate build the list one call at a time, and each update names a task by the
// id its create result returned.
const TaskCreateSchema = z.object({ subject: z.string().min(1) });
const TaskCreatedSchema = z.string().regex(/^Task #(\w+) created successfully/u);
const TaskUpdateSchema = z.object({
  taskId: z.string().min(1),
  status: z.enum(["pending", "in_progress", "completed", "deleted"]).optional(),
  subject: z.string().min(1).optional(),
});

/** Plan-bearing tool calls are shown as the checklist, never as their own tool rows. */
export function isPlanItem(item: TranscriptItem): item is ToolCall {
  return (
    item.kind === "tool_call" &&
    (item.tool === "TodoWrite" || item.tool === "TaskCreate" || item.tool === "TaskUpdate")
  );
}

/**
 * Applies plan updates in transcript order (pass every turn's items, oldest first). TodoWrite
 * replaces the plan; Claude's task list lives in its session, so it carries across turns.
 * Returns the plan after each plan item that changed it (an empty plan clears the checklist).
 */
export function planStates(items: readonly TranscriptItem[]): Map<TranscriptItem, TranscriptPlan> {
  const states = new Map<TranscriptItem, TranscriptPlan>();
  const tasks = new Map<string, TranscriptPlan["steps"][number]>();
  for (const item of items) {
    if (!isPlanItem(item) || item.status === "failed") continue;
    if (item.tool === "TodoWrite") {
      const parsed = TodoWriteSchema.safeParse(item.input);
      if (!parsed.success) continue;
      states.set(item, {
        steps: parsed.data.todos.map((todo, index) => ({
          id: String(index),
          text: todo.content,
          status: todo.status,
        })),
      });
      continue;
    }
    if (item.tool === "TaskCreate") {
      const input = TaskCreateSchema.safeParse(item.input);
      const created = TaskCreatedSchema.safeParse(item.output);
      const id = created.success ? /^Task #(\w+)/u.exec(created.data)?.[1] : undefined;
      if (!input.success || !id) continue;
      tasks.set(id, { id, text: input.data.subject, status: "pending" });
    } else {
      const input = TaskUpdateSchema.safeParse(item.input);
      const task = input.success ? tasks.get(input.data.taskId) : undefined;
      if (!input.success || !task) continue;
      if (input.data.status === "deleted") tasks.delete(input.data.taskId);
      else
        tasks.set(input.data.taskId, {
          ...task,
          status: input.data.status ?? task.status,
          text: input.data.subject ?? task.text,
        });
    }
    // Deleting every task clears the checklist.
    states.set(item, { steps: [...tasks.values()].map((step) => ({ ...step })) });
  }
  return states;
}
