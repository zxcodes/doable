import type { TranscriptItem } from "@doable/protocol/transcript";
import { z } from "zod";

const QuestionInput = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().min(1),
        header: z.string().min(1).optional(),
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

/** Tool work in a turn: what Doable's tool activity groups and step rows render. */
export type ToolActivityItem = Extract<
  TranscriptItem,
  { kind: "command" | "file_change" | "tool_call" }
>;

export type ToolActivityCategory =
  | "read"
  | "search"
  | "list"
  | "command"
  | "edit"
  | "web"
  | "image"
  | "agent"
  | "task"
  | "tool";

export type ToolActivityStatus =
  | "running"
  | "completed"
  | "stopped"
  | "failed"
  | "declined"
  | "proposed";

export function isToolActivity(item: TranscriptItem): item is ToolActivityItem {
  return item.kind === "command" || item.kind === "file_change" || item.kind === "tool_call";
}

const APP_ROOT = "/mnt/workspace/chat/app/";
const ATTACHMENTS = /^\/mnt\/workspace\/chat\/attachments\/[^/]+\/(?:.*\/)?/u;

/** Sandbox paths read relative to the app; an attachment reads as its file name. */
export function compactPath(path: string) {
  if (path.startsWith(APP_ROOT)) return path.slice(APP_ROOT.length);
  return path.replace(ATTACHMENTS, "");
}

/**
 * Codex's native items with no Claude equivalent (Doable's labelled tools): a step and a group
 * of one read as the sentence, not as the tool's name.
 */
const labelledTools = new Map<string, readonly [running: string, done: string]>([
  ["image_generation", ["Generating an image", "Generated an image"]],
  ["context_compaction", ["Compacting the conversation", "Compacted the conversation"]],
]);

export function labelledToolText(item: ToolActivityItem) {
  const labels = item.kind === "tool_call" ? labelledTools.get(item.tool) : undefined;
  if (!labels) return null;
  return toolActivityStatus(item) === "running" ? labels[0] : labels[1];
}

/** Exact native tool names only. An arbitrary shell script or MCP name is not a semantic hint. */
function toolCategory(tool: string): ToolActivityCategory {
  switch (tool.toLowerCase()) {
    case "read":
    case "read_file":
    case "readfile":
      return "read";
    case "grep":
    case "glob":
    case "search_files":
      return "search";
    case "ls":
    case "list":
    case "list_files":
    case "list_directory":
      return "list";
    case "bash":
    case "shell":
    case "exec_command":
      return "command";
    case "edit":
    case "multiedit":
    case "write":
    case "write_file":
    case "apply_patch":
      return "edit";
    case "webfetch":
    case "websearch":
    case "web_fetch":
    case "web_search":
      return "web";
    case "view_image":
    case "viewimage":
      return "image";
    case "task":
    case "agent":
      return "agent";
    default:
      return "tool";
  }
}

export function toolActivityCategory(item: ToolActivityItem): ToolActivityCategory {
  if (item.kind === "file_change") return "edit";
  if (item.kind === "tool_call") return toolCategory(item.tool);
  return item.activity ?? "command";
}

export function toolActivityStatus(item: ToolActivityItem): ToolActivityStatus {
  // Shells conventionally report SIGINT as 130: a stopped dev server is not a failed command.
  if (item.kind === "command" && item.exitCode === 130) return "stopped";
  if (item.status === "failed") return "failed";
  if (item.status === "declined") return "declined";
  if (item.kind === "file_change") return item.status === "proposed" ? "proposed" : "completed";
  if (item.status === "running") return "running";
  if (item.kind === "command" && item.exitCode !== null && item.exitCode !== 0) return "failed";
  return "completed";
}

function combinedStatus(statuses: readonly ToolActivityStatus[]): ToolActivityStatus {
  if (statuses.includes("running")) return "running";
  if (statuses.every((status) => status === "failed")) return "failed";
  if (statuses.includes("proposed")) return "proposed";
  if (statuses.every((status) => status === "declined")) return "declined";
  if (statuses.every((status) => status === "stopped")) return "stopped";
  return "completed";
}

function plural(count: number, one: string, many: string) {
  return count === 1 ? one : `${count} ${many}`;
}

function activityLabel(
  category: ToolActivityCategory,
  status: ToolActivityStatus,
  count: number,
  files = count,
): string {
  const active = status === "running";
  if (category === "read") {
    const what = plural(count, "a file", "files");
    return active ? `Reading ${what}` : `Read ${what}`;
  }
  if (category === "search") return active ? "Searching files" : "Searched files";
  if (category === "list") return active ? "Listing files" : "Listed files";
  if (category === "web") return active ? "Browsing the web" : "Browsed the web";
  if (category === "image") {
    const what = plural(count, "an image", "images");
    return active ? `Viewing ${what}` : `Viewed ${what}`;
  }
  if (category === "edit") {
    if (status === "proposed") return "Proposed file changes";
    const what = plural(files, "a file", "files");
    return active ? `Editing ${what}` : `Edited ${what}`;
  }
  if (category === "agent") {
    const what = plural(count, "an agent", "agents");
    return active ? `Running ${what}` : `Ran ${what}`;
  }
  if (category === "command") {
    const what = plural(count, "a command", "commands");
    return active ? `Running ${what}` : `Ran ${what}`;
  }
  const what = plural(count, "1 tool", "tools");
  return active ? `Using ${what}` : `Used ${what}`;
}

/** Clauses after the first continue the sentence: “Ran 2 commands, read a file”. */
function clause(part: string, index: number) {
  return index === 0 ? part : part.charAt(0).toLowerCase() + part.slice(1);
}

type ActivityBucket = {
  category: ToolActivityCategory;
  entries: ToolActivityStatus[];
  items: ToolActivityItem[];
};

function bucketLabel({ category, entries, items }: ActivityBucket, total: number): string {
  const status = combinedStatus(entries);
  if (status === "declined") {
    return category === "edit" ? "Skipped file changes" : "Skipped activity";
  }
  if (status === "failed") {
    if (category === "edit") return "File changes failed";
    if (category === "command") return entries.length === 1 ? "Command failed" : "Commands failed";
    return `${activityLabel(category, "running", entries.length)} failed`;
  }
  const single = total === 1 ? items[0] : undefined;
  if (category === "tool" && single?.kind === "tool_call")
    return labelledToolText(single) ?? single.tool;
  const files = new Set(
    items.flatMap((item) =>
      item.kind === "file_change" ? item.changes.map((change) => change.path) : [],
    ),
  ).size;
  return activityLabel(category, status, entries.length, files || entries.length);
}

/** One sentence for a run of tool work, its combined status and how many steps failed. */
export function summarizeToolActivity(items: readonly ToolActivityItem[]) {
  const categories = new Map<ToolActivityCategory, ActivityBucket>();
  const statuses = items.map(toolActivityStatus);
  for (const item of items) {
    const category = toolActivityCategory(item);
    const bucket = categories.get(category) ?? { category, entries: [], items: [] };
    bucket.entries.push(toolActivityStatus(item));
    bucket.items.push(item);
    categories.set(category, bucket);
  }
  const buckets = [...categories.values()];
  const parts = buckets.map((bucket) => bucketLabel(bucket, items.length)).map(clause);
  // A command that exited nonzero still ran; a group header counts the failure beside it.
  const headerParts = buckets
    .map((bucket) =>
      bucket.category === "command" && combinedStatus(bucket.entries) === "failed"
        ? activityLabel(bucket.category, "completed", bucket.entries.length)
        : bucketLabel(bucket, items.length),
    )
    .map(clause);
  const fallback = "Thought process";
  return {
    label: parts.join(", ") || fallback,
    /** Clauses for a group header, whose failure count is shown beside them. */
    headerParts: headerParts.length > 0 ? headerParts : [fallback],
    category: items[0] ? toolActivityCategory(items[0]) : ("tool" as const),
    status: items.length > 0 ? combinedStatus(statuses) : ("completed" as const),
    failedCount: statuses.filter((status) => status === "failed").length,
  };
}

// Tool failures carry `{ error }` or `{ message }`, sometimes as MCP text content.
const JsonTextSchema = z.string().transform((text, context) => {
  try {
    return z.json().parse(JSON.parse(text));
  } catch {
    context.addIssue({ code: "custom", message: "Not JSON" });
    return z.NEVER;
  }
});
const ToolErrorSchema = z.union([
  z.object({ error: z.string().min(1) }).transform(({ error }) => error),
  z.object({ message: z.string().min(1) }).transform(({ message }) => message),
]);
const ToolErrorOutputSchema = z.union([
  ToolErrorSchema,
  JsonTextSchema.pipe(ToolErrorSchema),
  z
    .object({
      content: z
        .array(z.object({ type: z.literal("text"), text: JsonTextSchema.pipe(ToolErrorSchema) }))
        .min(1),
    })
    .transform(({ content }) => content[0]!.text),
]);

/** The sentence a failed tool call reports, not the last line of its JSON envelope. */
export function toolCallErrorMessage(item: Extract<ToolActivityItem, { kind: "tool_call" }>) {
  const parsed = ToolErrorOutputSchema.safeParse(item.output);
  return parsed.success ? parsed.data : null;
}

/** A tool payload as display text: strings as they are, anything else as indented JSON. */
export function summarizeToolPayload(
  value: Extract<ToolActivityItem, { kind: "tool_call" }>["input"],
): string | null {
  if (value === undefined || value === null) return null;
  let text: string;
  const plain = z.string().safeParse(value);
  if (plain.success) {
    text = plain.data;
  } else {
    try {
      text = JSON.stringify(value, null, 2) ?? "";
    } catch {
      text = Object.prototype.toString.call(value);
    }
  }
  const trimmed = text.trim();
  return trimmed || null;
}

function diffLineCounts(diff: string) {
  let added = 0;
  let removed = 0;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) inHunk = false;
    else if (line.startsWith("@@")) inHunk = true;
    else if (inHunk && line.startsWith("+")) added += 1;
    else if (inHunk && line.startsWith("-")) removed += 1;
  }
  return { added, removed };
}

/**
 * Line counts for one recorded file change. A whole-file add or delete recorded as the file's
 * content rather than a unified diff added or removed every line.
 */
export function fileChangeLineCounts(change: {
  kind: "add" | "update" | "delete" | "rename";
  diff: string | null;
}) {
  if (!change.diff) return { added: 0, removed: 0 };
  const unified = change.diff.split("\n").some((line) => line.startsWith("@@"));
  if (unified || (change.kind !== "add" && change.kind !== "delete"))
    return diffLineCounts(change.diff);
  const lines = change.diff.replace(/\n$/u, "").split("\n").length;
  return change.kind === "add" ? { added: lines, removed: 0 } : { added: 0, removed: lines };
}

/** Compact elapsed time for trailing meta: `760ms`, `1.2s`, `2m 5s`. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1).replace(/\.0$/, "")}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
}
