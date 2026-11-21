import {
  useIsMutating,
  useMutation,
  useMutationState,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { createWorkspaceProject } from "../projects/projects.functions";
import { composerSubmission, postChatAction, type ComposerSubmission } from "./chat";
import type { Delivery } from "./components/transcript";
import { projectsQueryOptions } from "./queries";

const sendKey = ["send-prompt"];

export function useSendPending() {
  return useIsMutating({ mutationKey: sendKey, exact: true }) > 0;
}

/** Sends a prompt; a new thread navigates to its project as soon as the project exists. */
export function useSendPrompt() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationKey: sendKey,
    mutationFn: async (input: ComposerSubmission) => {
      const title = input.prompt || input.attachments?.[0]?.name || "New thread";
      const result = await createWorkspaceProject({ data: { title: title.slice(0, 80) } });
      if ("error" in result) throw new Error(result.error);
      const { id } = result;
      await postChatAction(id, { action: "send", ...input });
      return id;
    },
    onSuccess: (projectId) => {
      void queryClient.invalidateQueries({
        queryKey: projectsQueryOptions().queryKey,
        exact: true,
      });
      void navigate({ to: "/p/$projectId", params: { projectId } });
    },
  });
}

/**
 * The newest send for this page, as the transcript shows it. A new thread's send has no project
 * yet, so it belongs to whichever page is open next.
 */
export function useDelivery(): Delivery | undefined {
  const latest = useMutationState({
    filters: { mutationKey: sendKey },
    select: (mutation) => ({
      status: mutation.state.status,
      error: mutation.state.error,
      variables: composerSubmission.safeParse(mutation.state.variables).data,
    }),
  }).at(-1);
  if (!latest?.variables) return undefined;
  if (latest.status === "pending") return { prompt: latest.variables.prompt, state: "sending" };
  if (latest.status === "error")
    return {
      prompt: latest.variables.prompt,
      state: "failed",
      error: latest.error instanceof Error ? latest.error.message : "The prompt was not sent.",
    };
  return undefined;
}
