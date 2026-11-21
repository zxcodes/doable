import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";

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

function workbenchQuery<Data>(view: keyof typeof schemas, schema: z.ZodType<Data>) {
  return (projectId: string, enabled = true, path?: string) =>
    queryOptions({
      queryKey: ["workbench", projectId, view, path],
      enabled,
      retry: false,
      refetchInterval: view === "changes" ? 3000 : 1500,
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

export const workbenchQueries = {
  preview: workbenchQuery("preview", schemas.preview),
  files: workbenchQuery("files", schemas.files),
  file: workbenchQuery("file", schemas.file),
  changes: workbenchQuery("changes", schemas.changes),
  terminal: workbenchQuery("terminal", schemas.terminal),
};
