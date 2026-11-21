import { useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { z } from "zod";

import { createWorkspaceProject } from "../projects/projects.functions";
import { composerSubmission, postChatAction, waitForChat } from "./chat";
import type { ProjectView, ThreadSummary } from "./model";
import { projectQueryOptions, projectsQueryOptions } from "./queries";

const openingKey = ["opening-message"];
const opening = z.object({
  projectId: z.string(),
  submission: composerSubmission,
  from: z.object({ left: z.number(), top: z.number() }).optional(),
});

/** Delivers a new thread's first message once its sandbox answers. */
function useDeliverOpening() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: openingKey,
    retry: false,
    mutationFn: async ({ projectId, submission }: z.infer<typeof opening>) => {
      await waitForChat(projectId);
      await postChatAction(projectId, { action: "send", ...submission });
    },
    onSettled: (_, __, { projectId }) => {
      void queryClient.invalidateQueries({ queryKey: projectQueryOptions(projectId).queryKey });
      void queryClient.invalidateQueries({
        queryKey: projectsQueryOptions().queryKey,
        exact: true,
      });
    },
  });
}

export function useSendPrompt() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const deliver = useDeliverOpening();
  return useMutation({
    retry: false,
    mutationFn: async ({
      submission,
      from,
      warmId,
      agent = "claude",
    }: Omit<z.infer<typeof opening>, "projectId"> & {
      warmId?: string;
      agent?: ProjectView["agent"];
    }) => {
      const title = (submission.prompt || submission.attachments?.[0]?.name || "New app").slice(
        0,
        80,
      );
      const data = { title, warmId, agent };
      const result = await createWorkspaceProject({ data });
      if ("error" in result) throw new Error(result.error);
      const projectId = result.id;
      const project: ProjectView = {
        id: projectId,
        title,
        status: "starting",
        agent,
      };
      queryClient.setQueryData<ProjectView | null>(
        projectQueryOptions(projectId).queryKey,
        project,
      );
      const list = projectsQueryOptions().queryKey;
      void queryClient.cancelQueries({ queryKey: list, exact: true }).then(() => {
        queryClient.setQueryData<ThreadSummary[]>(list, (projects) => [
          {
            id: projectId,
            title,
            status: "starting",
            updatedAt: new Date().toISOString(),
            agent: project.agent,
          },
          ...(projects ?? []).filter((thread) => thread.id !== projectId),
        ]);
      });
      deliver.mutate({ projectId, submission, from });
      if (router.state.location.pathname === "/") {
        await router.navigate({ to: "/p/$projectId", params: { projectId } });
      }
    },
  });
}

/**
 * The thread's first message while it is being delivered or after it failed, with Retry: the
 * same submission runs again under the same key, so the bubble follows the newest attempt.
 */
export function useOpeningMessage(projectId: string) {
  const deliver = useDeliverOpening();
  const latest = useMutationState({
    filters: {
      mutationKey: openingKey,
      exact: true,
      predicate: ({ state }) => opening.safeParse(state.variables).data?.projectId === projectId,
    },
    select: ({ state }) => {
      const variables = opening.safeParse(state.variables).data;
      if (!variables) return undefined;
      const error = state.error instanceof Error ? state.error.message : undefined;
      return { ...variables, error };
    },
  }).at(-1);
  if (!latest) return undefined;
  const { projectId: id, submission, error } = latest;
  return {
    ...latest,
    // The composer has already moved into place; a retry does not animate it again.
    retry:
      error && !deliver.isPending ? () => deliver.mutate({ projectId: id, submission }) : undefined,
  };
}
