import type { TranscriptItem } from "@doable/protocol/transcript";
import { z } from "zod";

const QuestionInput = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().min(1),
        options: z
          .array(z.object({ label: z.string().min(1), description: z.string().optional() }))
          .max(20),
        multiSelect: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(20),
});

export function questionPrompts(item: TranscriptItem) {
  if (item.kind !== "tool_call" || item.tool !== "AskUserQuestion") return;
  return QuestionInput.safeParse(item.input).data?.questions;
}

/** One row under a turn's tool line. */
export type TurnStep = {
  id: string;
  status: "not-started" | "working" | "published" | "failed";
  verb: "Added" | "Edited" | "Deleted" | "Renamed" | "Ran" | "Used" | "Read";
  /** A path, command or tool name, set in mono. */
  target: string;
  durationMs?: number;
  output?: string | null;
  diff?: string | null;
  exitCode?: number | null;
};

const changeVerb = {
  add: "Added",
  update: "Edited",
  delete: "Deleted",
  rename: "Renamed",
} as const;

const presentVerb = {
  Added: "Adding",
  Edited: "Editing",
  Deleted: "Deleting",
  Renamed: "Renaming",
  Ran: "Running",
  Used: "Using",
  Read: "Reading",
} as const;

/** The row's verb, in the present while the step runs: "Editing src/OrderSummary.jsx". */
export function stepLabel(step: TurnStep) {
  if (step.status === "not-started") return "Stopped";
  return step.status === "working" ? presentVerb[step.verb] : step.verb;
}

function stepStatus(status: string): TurnStep["status"] {
  if (status === "declined") return "not-started";
  if (status === "failed") return "failed";
  if (status === "running" || status === "proposed") return "working";
  return "published";
}

const toolTarget = z.object({
  file_path: z.string().optional(),
  path: z.string().optional(),
  pattern: z.string().optional(),
});

export function turnSteps(items: TranscriptItem[], durations: Record<string, number>): TurnStep[] {
  return items.flatMap((item): TurnStep[] => {
    switch (item.kind) {
      case "file_change":
        return item.changes.map((change, index) => ({
          id: `${item.id}:${index}`,
          status: stepStatus(item.status),
          verb: changeVerb[change.kind],
          target: change.path.replace(/^\/mnt\/workspace\/chat\/app\//u, ""),
          diff: change.diff,
          durationMs: durations[item.id],
        }));
      case "command":
        return [
          {
            id: item.id,
            status: stepStatus(item.status),
            verb: "Ran",
            target: item.command,
            durationMs: item.durationMs ?? undefined,
            output: item.output,
            exitCode: item.exitCode,
          },
        ];
      case "tool_call": {
        const input = toolTarget.safeParse(item.input).data;
        const target = input?.file_path ?? input?.path ?? input?.pattern ?? item.tool;
        return [
          {
            id: item.id,
            status: stepStatus(item.status),
            verb: item.tool === "Read" ? "Read" : "Used",
            target: target.replace(/^\/mnt\/workspace\/chat\/app\//u, ""),
            durationMs: durations[item.id],
            output: z.string().safeParse(item.output).data,
          },
        ];
      }
      default:
        return [];
    }
  });
}

function count(n: number, one: string, many: string) {
  return n === 1 ? one : many.replace("#", String(n));
}

/** "Ran 1 command, edited 2 files, added 1". */
export function stepsSummary(steps: TurnStep[]): string {
  const of = (verb: TurnStep["verb"]) => steps.filter((step) => step.verb === verb).length;
  const commands = of("Ran");
  const parts: string[] = [];
  if (commands) parts.push(count(commands, "ran 1 command", "ran # commands"));
  if (of("Edited")) parts.push(count(of("Edited"), "edited 1 file", "edited # files"));
  if (of("Added")) parts.push(`added ${of("Added")}`);
  if (of("Deleted")) parts.push(`deleted ${of("Deleted")}`);
  if (of("Renamed")) parts.push(`renamed ${of("Renamed")}`);
  if (of("Used")) parts.push(count(of("Used"), "used 1 tool", "used # tools"));
  if (!parts.length && of("Read")) parts.push(count(of("Read"), "read 1 file", "read # files"));
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatSeconds(ms: number) {
  return `${(ms / 1000).toFixed(1)} s`;
}
