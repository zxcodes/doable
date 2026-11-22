import { queryOptions } from "@tanstack/react-query";

import {
  readReviewerAllowance,
  readReviewerSignIn,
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

/** Whether the sign-in page offers reviewer sign-in (reviewer mode is on and not expired). */
export const reviewerSignInQueryOptions = () =>
  queryOptions({ queryKey: ["reviewer-sign-in"], queryFn: () => readReviewerSignIn() });

/** A reviewer's turns left today; refreshed after each send. */
export const reviewerAllowanceQueryOptions = () =>
  queryOptions({ queryKey: ["reviewer-allowance"], queryFn: () => readReviewerAllowance() });
