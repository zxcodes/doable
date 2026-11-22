import {
  useMutation,
  useMutationState,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { z } from "zod";

import { createWorkspaceProject, createWorkspaceRace } from "../projects/projects.functions";
import {
  chatReadyKey,
  composerSubmission,
  openingKey,
  postChatAction,
  waitForChat,
  type ComposerSubmission,
} from "./chat";
import type { ProjectView, RaceView, ThreadSummary } from "./model";
import type { RaceChoice } from "./new-app-choice";
import { projectQueryOptions, projectsQueryOptions, raceQueryOptions } from "./queries";
import { raceSides } from "./race";

const opening = z.object({
  projectId: z.string(),
  submission: composerSubmission,
  from: z.object({ left: z.number(), top: z.number() }).optional(),
  /** The owner's Retry: it starts the sandbox even inside an earlier busy answer's window. */
  retry: z.boolean().optional(),
});

/**
 * Each first message still on its way, so Keep this one can call off the dropped side's: the
 * wait for its sandbox can be aborted, a request already at the relay only awaited.
 */
const openingDeliveries = new Map<
  string,
  { controller: AbortController; posting: boolean; delivery?: Promise<number> }
>();

const isOpeningOf = (projectId: string) => (mutation: { state: { variables: unknown } }) =>
  opening.safeParse(mutation.state.variables).data?.projectId === projectId;

function forgetOpening(queryClient: QueryClient, projectId: string) {
  const cache = queryClient.getMutationCache();
  for (const mutation of cache.findAll({
    mutationKey: openingKey,
    exact: true,
    predicate: isOpeningOf(projectId),
  }))
    cache.remove(mutation);
}

/**
 * Calls off a first message so nothing more is sent to an app the owner let go, and forgets it.
 * A wait for the sandbox is aborted; a request already at the relay cannot be recalled, so it
 * settles first. Resolves whether the message was delivered, so its turn can be stopped.
 */
export async function cancelOpening(queryClient: QueryClient, projectId: string) {
  const delivered = queryClient
    .getMutationCache()
    .findAll({ mutationKey: openingKey, exact: true, predicate: isOpeningOf(projectId) })
    .some((mutation) => mutation.state.status === "success");
  const entry = openingDeliveries.get(projectId);
  if (entry && !entry.posting) entry.controller.abort();
  const sent = entry?.delivery
    ? await entry.delivery.then(
        () => true,
        () => false,
      )
    : false;
  forgetOpening(queryClient, projectId);
  return delivered || sent;
}

/**
 * Per app, how many pages show its first message, and when the last of them went away. A first
 * message delivered before that is one the owner already saw arrive: returning to the app
 * replays it, so it gets no bubble. One delivered while no page had shown the app yet (a warm
 * sandbox answering before the page mounts) still shows until it is a turn.
 */
const openingViewers = new Map<string, number>();
const openingLeftAt = new Map<string, number>();

function useOpeningViewer(projectId: string) {
  useEffect(() => {
    openingViewers.set(projectId, (openingViewers.get(projectId) ?? 0) + 1);
    return () => {
      const left = Date.now();
      openingViewers.set(projectId, (openingViewers.get(projectId) ?? 1) - 1);
      // StrictMode's remount comes back at once; only a page that stays gone counts as left.
      setTimeout(() => {
        if (!openingViewers.get(projectId)) openingLeftAt.set(projectId, left);
      });
    };
  }, [projectId]);
  return openingLeftAt.get(projectId) ?? 0;
}

/** Delivers the first message; resolves when it was delivered, for the bubble's own reading. */
async function deliverOpening(
  queryClient: QueryClient,
  { projectId, submission, retry }: z.infer<typeof opening>,
  entry: { controller: AbortController; posting: boolean },
) {
  const { signal } = entry.controller;
  await waitForChat(projectId, signal, retry);
  // The sandbox answered: open the stream now rather than at the next readiness poll.
  void queryClient.invalidateQueries({ queryKey: chatReadyKey(projectId) });
  entry.posting = true;
  await postChatAction(projectId, { action: "send", ...submission }, signal);
  return Date.now();
}

/** Delivers a new thread's first message once its sandbox answers. */
function useDeliverOpening() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: openingKey,
    retry: false,
    // A failed first message stays on its bubble until it is retried, discarded or recorded
    // (chat.ts forgets it once the journal answers).
    gcTime: Infinity,
    mutationFn: (input: z.infer<typeof opening>) => {
      const { projectId } = input;
      openingDeliveries.get(projectId)?.controller.abort();
      const entry = { controller: new AbortController(), posting: false };
      const delivery = deliverOpening(queryClient, input, entry).finally(() => {
        if (openingDeliveries.get(projectId) === entry) openingDeliveries.delete(projectId);
      });
      openingDeliveries.set(projectId, Object.assign(entry, { delivery }));
      return delivery;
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
        // Claude's model alias is "default"; Codex without a model runs its catalog's default.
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
 * The thread's first message while this page delivers it or after it failed, with Retry and
 * Discard: the same submission runs again under the same key, so the bubble follows the newest
 * attempt. `status` is the delivery's own; the journal decides when it is answered.
 */
export function useOpeningMessage(projectId: string) {
  const queryClient = useQueryClient();
  const deliver = useDeliverOpening();
  const since = useOpeningViewer(projectId);
  const latest = useMutationState({
    filters: { mutationKey: openingKey, exact: true, predicate: isOpeningOf(projectId) },
    select: ({ state }) => {
      const variables = opening.safeParse(state.variables).data;
      if (!variables) return undefined;
      const error = state.error instanceof Error ? state.error.message : undefined;
      const deliveredAt = z.number().safeParse(state.data).data;
      return { ...variables, status: state.status, variables: state.variables, error, deliveredAt };
    },
  }).at(-1);
  if (!latest) return undefined;
  const { projectId: id, submission, error } = latest;
  return {
    ...latest,
    since,
    // The composer has already moved into place; a retry does not animate it again.
    retry:
      error && !deliver.isPending
        ? () => {
            forgetOpening(queryClient, id);
            deliver.mutate({ projectId: id, submission, retry: true });
          }
        : undefined,
    discard: error ? () => forgetOpening(queryClient, id) : undefined,
  };
}
