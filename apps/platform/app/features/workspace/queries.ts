import { queryOptions } from "@tanstack/react-query";

import {
  readWorkspaceProject,
  readWorkspaceProjects,
  readWorkspaceRace,
  readWorkspaceSession,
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

export const raceQueryOptions = (raceId: string) =>
  queryOptions({
    queryKey: ["races", raceId],
    queryFn: () => readWorkspaceRace({ data: { raceId } }),
  });
