import {
  useIsMutating,
  useMutation,
  useMutationState,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { z } from "zod";

import { createWorkspaceProject } from "../projects/projects.functions";
import { postChatAction } from "./chat";
import type { Delivery } from "./components/transcript";
import { projectsQueryOptions } from "./queries";

const sendKey = ["send-prompt"];
const sendInput = z.object({ projectId: z.string().optional(), prompt: z.string() });
type SendInput = z.infer<typeof sendInput>;

export function useSendPending() {
  return useIsMutating({ mutationKey: sendKey, exact: true }) > 0;
}

/** Sends a prompt; a new thread navigates to its project as soon as the project exists. */
export function useSendPrompt() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationKey: sendKey,
    mutationFn: async ({ prompt }: SendInput) => {
      const result = await createWorkspaceProject({ data: { title: prompt.slice(0, 80) } });
      if ("error" in result) throw new Error(result.error);
      const { id } = result;
      await postChatAction(id, { action: "send", prompt });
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
export function useDelivery(projectId?: string): Delivery | undefined {
  const latest = useMutationState({
    filters: { mutationKey: sendKey },
    select: (mutation) => ({
      status: mutation.state.status,
      error: mutation.state.error,
      variables: sendInput.safeParse(mutation.state.variables).data,
    }),
  }).at(-1);
  if (!latest?.variables) return undefined;
  if (latest.variables.projectId && latest.variables.projectId !== projectId) return undefined;
  if (latest.status === "pending") return { prompt: latest.variables.prompt, state: "sending" };
  if (latest.status === "error")
    return {
      prompt: latest.variables.prompt,
      state: "failed",
      error: latest.error instanceof Error ? latest.error.message : "The prompt was not sent.",
    };
  return undefined;
}
