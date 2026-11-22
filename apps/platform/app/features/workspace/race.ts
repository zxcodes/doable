import { z } from "zod";

import type { ChatTurn } from "./chat";
import {
  agentStatusLabel,
  type ProjectStatus,
  type ProjectView,
  type ThreadSummary,
} from "./model";
import { isPlanItem } from "./transcript-plan";
import {
  isToolActivity,
  questionPrompts,
  toolActivityCategory,
  type ToolActivityItem,
} from "./turn-steps";

export const raceSides = ["claude", "codex"] as const satisfies readonly ProjectView["agent"][];

export const raceAgentNames = {
  claude: "Claude",
  codex: "Codex",
} as const satisfies Record<ProjectView["agent"], string>;

/**
 * A race's one status for its pill: working while either side works, then failed, limited,
 * ready, and not started only when neither side has started.
 */
const raceStatusOrder = [
  "starting",
  "working",
  "failed",
  "limited",
  "ready",
  "stopped",
  "not-started",
] as const satisfies readonly ProjectStatus[];

export function raceStatus(sides: Record<ProjectView["agent"], ProjectStatus>) {
  return (
    raceStatusOrder.find((status) => raceSides.some((side) => sides[side] === status)) ??
    "not-started"
  );
}

/** "Claude Code · Working, Codex · Ready to review": both sides, as a race's pill is named. */
export function raceStatusLabel(sides: Record<ProjectView["agent"], ProjectStatus>) {
  return raceSides.map((side) => agentStatusLabel(side, sides[side])).join(", ");
}

/** A row in an app list: one app, or an active race shown once for both of its apps. */
export type AppListEntry =
  | { kind: "app"; thread: ThreadSummary }
  | {
      kind: "race";
      id: string;
      title: string;
      updatedAt: string;
      sides: Record<ProjectView["agent"], ThreadSummary>;
    };

/**
 * Folds each active race's two apps into one row, placed where its newer app sits and dated by
 * it. A race missing a side (it is being settled) lists the side it has as a plain app.
 */
export function appListEntries(threads: readonly ThreadSummary[]): AppListEntry[] {
  const races = new Map<string, Partial<Record<ProjectView["agent"], ThreadSummary>>>();
  for (const thread of threads)
    if (thread.race)
      races.set(thread.race.id, { ...races.get(thread.race.id), [thread.race.side]: thread });
  const entries: AppListEntry[] = [];
  const placed = new Set<string>();
  for (const thread of threads) {
    const race = thread.race ? races.get(thread.race.id) : undefined;
    if (!thread.race || !race?.claude || !race.codex) {
      entries.push({ kind: "app", thread });
      continue;
    }
    if (placed.has(thread.race.id)) continue;
    placed.add(thread.race.id);
    const { claude, codex } = race;
    entries.push({
      kind: "race",
      id: thread.race.id,
      title: claude.title,
      updatedAt: claude.updatedAt > codex.updatedAt ? claude.updatedAt : codex.updatedAt,
      sides: { claude, codex },
    });
  }
  return entries;
}

export function entryTitle(entry: AppListEntry) {
  return entry.kind === "race" ? `${entry.title} · race` : entry.thread.title;
}

export function entryUpdatedAt(entry: AppListEntry) {
  return entry.kind === "race" ? entry.updatedAt : entry.thread.updatedAt;
}

/** A lane's status: its newest turn while the journal has one, else the project's. */
export function laneStatus(
  turn: ChatTurn | undefined,
  project: Pick<ProjectView, "status">,
): ProjectStatus {
  if (!turn) return project.status;
  const status = turn.outcome?.status ?? "working";
  return status === "limited" ? (project.status === "limited" ? "limited" : "ready") : status;
}

/**
 * The step a running turn is on: its newest running tool step, else its newest step. A plan
 * update or a question is its own card in the transcript, never a step.
 */
export function currentStep(turn: ChatTurn): ToolActivityItem | undefined {
  const steps = turn.items.filter(
    (item): item is ToolActivityItem =>
      isToolActivity(item) && !isPlanItem(item) && !questionPrompts(item),
  );
  for (let index = steps.length - 1; index >= 0; index--)
    if (steps[index]?.status === "running") return steps[index];
  return steps.at(-1);
}

// Exact argument names harnesses use for the file an edit tool writes.
const EditTargetSchema = z
  .object({ file_path: z.string().min(1), filePath: z.string().min(1), path: z.string().min(1) })
  .partial()
  .passthrough()
  .transform((input) => input.file_path ?? input.filePath ?? input.path ?? null);

/** How many distinct files the turn's edits touched, whichever harness recorded them. */
export function turnEditedFiles(turn: Pick<ChatTurn, "items">) {
  const paths = new Set<string>();
  for (const item of turn.items) {
    if (!isToolActivity(item) || toolActivityCategory(item) !== "edit") continue;
    if (item.kind === "file_change") for (const change of item.changes) paths.add(change.path);
    else if (item.kind === "tool_call") {
      const path = EditTargetSchema.safeParse(item.input).data;
      if (path) paths.add(path);
    }
  }
  return paths.size;
}

/**
 * The race's prompt strip: the newest prompt either lane has, marked as a follow-up once there
 * is more than one. Before either journal has a turn it is the opening message being delivered.
 */
export function racePrompt(lanes: readonly { turns?: readonly ChatTurn[] }[], opening?: string) {
  let newest: { prompt: string; count: number } | undefined;
  for (const { turns = [] } of lanes) {
    const latest = turns.at(-1);
    if (latest && (!newest || turns.length > newest.count))
      newest = { prompt: latest.prompt, count: turns.length };
  }
  if (!newest) return opening ? { prompt: opening, followUp: false } : undefined;
  return { prompt: newest.prompt, followUp: newest.count > 1 };
}
