import { useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { z } from "zod";

import { createWorkspaceProject, createWorkspaceRace } from "../projects/projects.functions";
import { composerSubmission, postChatAction, waitForChat, type ComposerSubmission } from "./chat";
import type { ProjectView, RaceView, ThreadSummary } from "./model";
import type { RaceChoice } from "./new-app-choice";
import { projectQueryOptions, projectsQueryOptions, raceQueryOptions } from "./queries";
import { raceSides } from "./race";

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

/** A new app's title: its prompt, else its first attachment's name. */
function openingTitle(submission: ComposerSubmission) {
  return (submission.prompt || submission.attachments?.[0]?.name || "New app").slice(0, 80);
}

/** Seeds a just-created app's caches so its page and the sidebar show it at once. */
function seedNewProject(queryClient: ReturnType<typeof useQueryClient>, project: ProjectView) {
  queryClient.setQueryData<ProjectView | null>(projectQueryOptions(project.id).queryKey, project);
  const list = projectsQueryOptions().queryKey;
  void queryClient.cancelQueries({ queryKey: list, exact: true }).then(() => {
    queryClient.setQueryData<ThreadSummary[]>(list, (projects) => [
      {
        id: project.id,
        title: project.title,
        status: project.status,
        updatedAt: new Date().toISOString(),
        agent: project.agent,
        race: project.race,
      },
      ...(projects ?? []).filter((thread) => thread.id !== project.id),
    ]);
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
      voice = false,
    }: Omit<z.infer<typeof opening>, "projectId"> & {
      warmId?: string;
      agent?: ProjectView["agent"];
      /** Started in voice mode: the app opens in voice mode too. */
      voice?: boolean;
    }) => {
      const title = openingTitle(submission);
      const data = { title, warmId, agent };
      const result = await createWorkspaceProject({ data });
      if ("error" in result) throw new Error(result.error);
      const projectId = result.id;
      seedNewProject(queryClient, { id: projectId, title, status: "starting", agent });
      deliver.mutate({ projectId, submission, from });
      if (router.state.location.pathname === "/") {
        await router.navigate({
          to: "/p/$projectId",
          params: { projectId },
          search: voice ? { voice } : {},
        });
      }
    },
  });
}

/**
 * Claude and Codex, side by side: creates both apps of a race, delivers the same submission
 * (text and attachments) to each with its own model through the opening-message path, and opens
 * the race page. Only Claude's app claims the warm start.
 */
export function useStartRace() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const deliver = useDeliverOpening();
  return useMutation({
    retry: false,
    mutationFn: async ({
      submission,
      from,
      warmId,
      choice,
      voice = false,
    }: Omit<z.infer<typeof opening>, "projectId"> & {
      warmId?: string;
      choice: RaceChoice;
      /** Started in voice mode: the race opens in voice mode too. */
      voice?: boolean;
    }) => {
      const title = openingTitle(submission);
      const race = await createWorkspaceRace({ data: { title, warmId } });
      if ("error" in race) throw new Error(race.error);
      queryClient.setQueryData<RaceView | null>(raceQueryOptions(race.id).queryKey, race);
      for (const side of raceSides) {
        const projectId = race[side];
        seedNewProject(queryClient, {
          id: projectId,
          title,
          status: "starting",
          agent: side,
          race: { id: race.id, side },
        });
        // Claude's model alias is "default"; Codex without a model uses its own default.
        const model = choice[side]?.model ?? (side === "claude" ? "default" : undefined);
        deliver.mutate({
          projectId,
          submission: { ...submission, model, effort: choice[side]?.effort },
          from: side === "claude" ? from : undefined,
        });
      }
      if (router.state.location.pathname === "/") {
        await router.navigate({
          to: "/race/$raceId",
          params: { raceId: race.id },
          search: voice ? { voice } : {},
        });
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
