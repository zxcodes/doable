import {
  ComputerTerminal01Icon,
  File01Icon,
  Folder01Icon,
  Globe02Icon,
  Image01Icon,
  PencilEdit02Icon,
  Search01Icon,
  Task01Icon,
  UserGroupIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { z } from "zod";

import {
  compactPath,
  labelledToolText,
  summarizeToolActivity,
  toolActivityStatus,
  type ToolActivityCategory,
  type ToolActivityItem,
} from "./turn-steps";

/** The icon each kind of tool step leads with, in step rows, race lanes and voice captions. */
export const stepCategoryIcons = {
  read: File01Icon,
  search: Search01Icon,
  list: Folder01Icon,
  command: ComputerTerminal01Icon,
  edit: PencilEdit02Icon,
  web: Globe02Icon,
  image: Image01Icon,
  agent: UserGroupIcon,
  task: Task01Icon,
  tool: Wrench01Icon,
} satisfies Record<ToolActivityCategory, IconSvgElement>;

/** Running and finished verbs for one step, or null when the label already says it. */
function stepVerbs(category: ToolActivityCategory) {
  switch (category) {
    case "read":
      return ["Reading", "Read"] as const;
    case "search":
      return ["Searching", "Searched"] as const;
    case "list":
      return ["Listing", "Listed"] as const;
    case "web":
      return ["Fetching", "Fetched"] as const;
    case "image":
      return ["Viewing", "Viewed"] as const;
    case "command":
      return ["Running", "Ran"] as const;
    case "edit":
      return ["Editing", "Edited"] as const;
    default:
      return null;
  }
}

// Exact argument names harnesses use for the target of a native tool.
const ToolTargetSchema = z
  .object({
    file_path: z.string().min(1),
    filePath: z.string().min(1),
    path: z.string().min(1),
    pattern: z.string().min(1),
    url: z.string().min(1),
    query: z.string().min(1),
    command: z.string().min(1),
  })
  .partial()
  .passthrough()
  .transform(
    (input) =>
      input.file_path ??
      input.filePath ??
      input.path ??
      input.pattern ??
      input.url ??
      input.query ??
      input.command ??
      null,
  );

/** The command's first line, without a leading `cd <dir> &&`; the row truncates it. */
function commandTarget(command: string) {
  const firstLine = command.trim().split("\n", 1)[0]?.trim() ?? "";
  const segment = firstLine.replace(/^cd\s+(?:'[^']*'|"[^"]*"|\S+)\s*&&\s*/, "");
  return compactPath(segment.replace(/\s+/g, " ")) || null;
}

function toolTarget(item: Extract<ToolActivityItem, { kind: "tool_call" }>) {
  const target = ToolTargetSchema.safeParse(item.input).data ?? null;
  return target && compactPath(target);
}

/** A step reads as a verb and its target: “Read  src/auth/refresh.ts”. */
export function stepPresentation(item: ToolActivityItem) {
  const summary = summarizeToolActivity([item]);
  const status = toolActivityStatus(item);
  const target =
    item.kind === "command"
      ? commandTarget(item.command)
      : item.kind === "file_change"
        ? item.changes.map((change) => compactPath(change.path)).join(", ") || null
        : summary.category === "image"
          ? (toolTarget(item)?.split("/").at(-1) ?? null)
          : toolTarget(item);
  const verbs = stepVerbs(summary.category);
  const labelled = labelledToolText(item);
  // A generated image names its file, as a viewed one does.
  if (labelled && item.kind === "tool_call")
    return { verb: labelled, target: toolTarget(item)?.split("/").at(-1) ?? null };
  if (summary.category === "tool" && item.kind === "tool_call")
    return { verb: status === "running" ? "Using" : "Used", target: item.tool };
  if (summary.category === "agent")
    return { verb: status === "running" ? "Running agent" : "Ran agent", target };
  if (!verbs) return { verb: summary.label, target: null };
  if (item.kind === "command" && item.exitCode === 130) return { verb: "Stopped", target };
  // The status glyph and error line carry failure; the verb says what was attempted.
  const verb =
    status === "declined"
      ? "Skipped"
      : status === "proposed"
        ? "Proposed"
        : (fileChangeVerb(item, status === "running") ?? verbs[status === "running" ? 0 : 1]);
  return { verb, target };
}

/** A change that only creates or only deletes files says so instead of "Edited". */
function fileChangeVerb(item: ToolActivityItem, running: boolean) {
  if (item.kind !== "file_change" || item.changes.length === 0) return null;
  if (item.changes.every((change) => change.kind === "delete"))
    return running ? "Deleting" : "Deleted";
  if (item.changes.every((change) => change.kind === "add"))
    return running ? "Creating" : "Created";
  return null;
}
