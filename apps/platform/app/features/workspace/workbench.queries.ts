import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";

import type { ChatTurn } from "./chat";

const schemas = {
  preview: z.object({
    url: z
      .url({ protocol: /^https?$/u })
      .refine((value) => {
        const url = URL.parse(value);
        if (!url || url.username || url.password) return false;
        return (
          (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)) ||
          (url.protocol === "https:" && url.hostname.endsWith(".preview.doable.farmaan.dev"))
        );
      })
      .nullable(),
  }),
  files: z.object({
    entries: z.array(z.object({ path: z.string(), kind: z.enum(["directory", "file"]) })),
    truncated: z.boolean(),
  }),
  file: z.object({ path: z.string(), content: z.string(), bytes: z.int().nonnegative() }),
  changes: z.object({
    head: z.string(),
    tree: z.string(),
    files: z.array(
      z.object({
        path: z.string(),
        status: z.enum(["A", "D", "M"]),
        additions: z.int().nonnegative().nullable(),
        deletions: z.int().nonnegative().nullable(),
        patch: z.string().nullable(),
        truncated: z.boolean(),
      }),
    ),
    truncated: z.boolean(),
  }),
  terminal: z.object({ output: z.string(), truncated: z.boolean() }),
};

/** Every workbench read for a thread; invalidate it when the workspace may have changed. */
export const workbenchKey = (projectId: string) => ["workbench", projectId] as const;

function workbenchQuery<Data>(
  view: keyof typeof schemas,
  schema: z.ZodType<Data>,
  interval: (data: Data | undefined) => number | false = () => false,
) {
  const refetchInterval = (query: { state: { data: Data | undefined } }) =>
    interval(query.state.data);
  return (projectId: string, enabled = true, path?: string) =>
    queryOptions({
      queryKey: [...workbenchKey(projectId), view, path],
      enabled,
      retry: false,
      refetchInterval,
      queryFn: async ({ signal }) => {
        const search = new URLSearchParams({ view });
        if (path) search.set("path", path);
        const response = await fetch(
          `/api/projects/${encodeURIComponent(projectId)}/workbench?${search}`,
          { signal },
        );
        if (!response.ok) throw new Error("Could not read the sandbox");
        return schema.parse(await response.json());
      },
    });
}

/**
 * Files, file and changes have no timer: the workbench invalidates them when `workbenchVersion`
 * moves. Preview polls until the app answers, then only renews its signed link. The terminal tail
 * polls while its pane, the only observer, is the visible tab.
 */
export const workbenchQueries = {
  preview: workbenchQuery("preview", schemas.preview, (data) => (data?.url ? 5 * 60_000 : 3000)),
  files: workbenchQuery("files", schemas.files),
  file: workbenchQuery("file", schemas.file),
  changes: workbenchQuery("changes", schemas.changes),
  terminal: workbenchQuery("terminal", schemas.terminal, () => 1500),
};

/**
 * Changes when a step that can touch the sandbox settles (a command, tool call or file change
 * finishes) or a turn ends, like Doable's review version.
 */
export function workbenchVersion(turns: readonly ChatTurn[]) {
  const parts: string[] = [];
  for (const turn of turns) {
    for (const item of turn.items) {
      if (
        (item.kind === "command" || item.kind === "tool_call" || item.kind === "file_change") &&
        item.status !== "running" &&
        item.status !== "proposed"
      ) {
        parts.push(`${item.id}:${item.status}`);
      }
    }
    parts.push(`${turn.id}:${turn.outcome?.status ?? "working"}`);
  }
  return parts.join("|");
}
