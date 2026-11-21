import { queryOptions } from "@tanstack/react-query";

import {
  readWorkspaceChanges,
  readWorkspaceFiles,
  readWorkspaceLogs,
  readWorkspaceProject,
  readWorkspaceProjects,
  readWorkspaceRevisions,
  readWorkspaceSession,
  readWorkspaceTurns,
} from "@/features/projects/projects.functions";

export const sessionQueryOptions = () =>
  queryOptions({ queryKey: ["session"], queryFn: () => readWorkspaceSession() });

export const projectsQueryOptions = () =>
  queryOptions({ queryKey: ["projects"], queryFn: () => readWorkspaceProjects() });

export const projectQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: ["projects", projectId],
    queryFn: () => readWorkspaceProject({ data: { projectId } }),
  });

export const turnsQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: ["projects", projectId, "turns"],
    queryFn: () => readWorkspaceTurns({ data: { projectId } }),
  });

export const revisionsQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: ["projects", projectId, "revisions"],
    queryFn: () => readWorkspaceRevisions({ data: { projectId } }),
  });

/** The sandbox now: a directory listing, plus the file at `path` and its siblings. */
export const filesQueryOptions = (projectId: string, path?: string) =>
  queryOptions({
    queryKey: ["projects", projectId, "files", path ?? ""],
    queryFn: () => readWorkspaceFiles({ data: { projectId, path } }),
  });

export const changesQueryOptions = (projectId: string, revision: number) =>
  queryOptions({
    queryKey: ["projects", projectId, "changes", revision],
    queryFn: () => readWorkspaceChanges({ data: { projectId, revision } }),
  });

export const logsQueryOptions = (projectId: string, revision: number) =>
  queryOptions({
    queryKey: ["projects", projectId, "logs", revision],
    queryFn: () => readWorkspaceLogs({ data: { projectId, revision } }),
  });
