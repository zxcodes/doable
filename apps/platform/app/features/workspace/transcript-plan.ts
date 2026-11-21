import type { TranscriptItem } from "@doable/protocol/transcript";
import { z } from "zod";

const TodoWrite = z.object({
  todos: z.array(
    z.object({
      content: z.string().min(1),
      status: z.enum(["pending", "in_progress", "completed"]),
    }),
  ),
});

export type TranscriptPlan = {
  steps: { id: string; text: string; status: "pending" | "in_progress" | "completed" }[];
};

/** The most recent valid checklist replaces the previous one in full. */
export function transcriptPlan(item: TranscriptItem): TranscriptPlan | undefined {
  if (item.kind !== "tool_call" || item.tool !== "TodoWrite" || item.status === "failed") return;
  const parsed = TodoWrite.safeParse(item.input);
  if (!parsed.success) return;
  return {
    steps: parsed.data.todos.map((todo, index) => ({
      id: String(index),
      text: todo.content,
      status: todo.status,
    })),
  };
}
