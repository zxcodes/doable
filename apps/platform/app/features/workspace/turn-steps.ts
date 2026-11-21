import type { TranscriptItem } from "@doable/protocol/transcript";

import type { ProjectStatus } from "./model";

/** One row under a turn's tool line. */
export type TurnStep = {
  id: string;
  status: ProjectStatus;
  verb: "Added" | "Edited" | "Deleted" | "Renamed" | "Ran" | "Used";
  /** A path, command or tool name, set in mono. */
  target: string;
  durationMs?: number;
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
} as const;

/** The row's verb, in the present while the step runs: "Editing src/OrderSummary.jsx". */
export function stepLabel(step: TurnStep) {
  return step.status === "working" ? presentVerb[step.verb] : step.verb;
}

function stepStatus(status: string): ProjectStatus {
  if (status === "failed" || status === "declined") return "failed";
  if (status === "running" || status === "proposed") return "working";
  return "published";
}

export function turnSteps(items: TranscriptItem[]): TurnStep[] {
  return items.flatMap((item): TurnStep[] => {
    switch (item.kind) {
      case "file_change":
        return item.changes.map((change, index) => ({
          id: `${item.id}:${index}`,
          status: stepStatus(item.status),
          verb: changeVerb[change.kind],
          target: change.path,
        }));
      case "command":
        return [
          {
            id: item.id,
            status: stepStatus(item.status),
            verb: "Ran",
            target: item.command,
            durationMs: item.durationMs ?? undefined,
          },
        ];
      case "tool_call":
        return [{ id: item.id, status: stepStatus(item.status), verb: "Used", target: item.tool }];
      default:
        return [];
    }
  });
}

/** The assistant's prose for a turn, one entry per message. */
export function turnProse(items: TranscriptItem[]): { id: string; text: string }[] {
  return items.flatMap((item) =>
    item.kind === "assistant_message" && item.text.trim()
      ? [{ id: item.id, text: item.text.trim() }]
      : [],
  );
}

function count(n: number, one: string, many: string) {
  return n === 1 ? one : many.replace("#", String(n));
}

const isBuild = (step: TurnStep) => step.verb === "Ran" && /\bbuild\b/u.test(step.target);

/** "Edited 2 files, added 1 and ran the build". */
export function stepsSummary(steps: TurnStep[]): string {
  const of = (verb: TurnStep["verb"]) => steps.filter((step) => step.verb === verb).length;
  const builds = steps.filter(isBuild).length;
  const commands = of("Ran") - builds;
  const parts: string[] = [];
  if (of("Edited")) parts.push(count(of("Edited"), "edited 1 file", "edited # files"));
  if (of("Added")) parts.push(`added ${of("Added")}`);
  if (of("Deleted")) parts.push(`deleted ${of("Deleted")}`);
  if (of("Renamed")) parts.push(`renamed ${of("Renamed")}`);
  if (commands) parts.push(count(commands, "ran 1 command", "ran # commands"));
  if (builds)
    parts.push(
      builds === 1
        ? "ran the build"
        : builds === 2
          ? "ran the build twice"
          : `ran the build ${builds} times`,
    );
  if (of("Used")) parts.push(count(of("Used"), "used 1 tool", "used # tools"));
  const last = parts.pop();
  if (!last) return "No file changes";
  const text = parts.length ? `${parts.join(", ")} and ${last}` : last;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What the running step is doing, for the shimmering tool line. */
export function activeLabel(steps: TurnStep[]): string {
  let running: TurnStep | undefined;
  for (const step of steps) if (step.status === "working") running = step;
  if (!running) return "Thinking";
  if (running.verb === "Ran") return isBuild(running) ? "Running the build" : "Running a command";
  if (running.verb === "Used") return "Using a tool";
  return "Editing files";
}

export function formatSeconds(ms: number) {
  return `${(ms / 1000).toFixed(1)} s`;
}
