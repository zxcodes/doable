import { useMutation } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";

import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import { NewAppChoiceContext, type AgentChoice } from "@/features/workspace/new-app-choice";
import { useSendPrompt } from "@/features/workspace/send";

export const Route = createFileRoute("/_authenticated/_workspace/")({
  component: NewThread,
  pendingComponent: NewThreadPending,
});

const warmResponse = z.object({ warmId: z.uuid() });

/**
 * Speculative start, as in Doable: opening a visible new-thread page reserves this owner's
 * warm project id and starts its sandbox before the first keystroke. Best effort; a failure
 * only means the first send starts cold.
 */
function useWarmProject() {
  const warm = useMutation({
    retry: false,
    mutationFn: async () => {
      const response = await fetch("/api/projects/warm", { method: "POST" });
      if (!response.ok) throw new Error("Could not warm a workspace");
      return warmResponse.parse(await response.json()).warmId;
    },
  });
  const { mutate, isIdle } = warm;
  // Page visibility is an external system: only a visible page starts a sandbox.
  useEffect(() => {
    if (!isIdle) return;
    const start = () => {
      if (document.visibilityState === "visible") mutate();
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => document.removeEventListener("visibilitychange", start);
  }, [isIdle, mutate]);
  return warm.data;
}

function NewThread() {
  const send = useSendPrompt();
  const warmId = useWarmProject();
  // The composer's agent and model choice; the agent is fixed when the app is created.
  const [choice, setChoice] = useState<AgentChoice>();
  const input = send.variables;
  return (
    <NewAppChoiceContext value={{ choice, setChoice }}>
      <WorkspaceView
        project={null}
        loading={false}
        delivery={
          send.error && input
            ? {
                ...input.submission,
                state: "unconfirmed",
                error: send.error.message,
                retry: () => send.mutate(input),
              }
            : undefined
        }
        onLaunch={
          send.isPending
            ? undefined
            : (submission, from) =>
                send.mutate({ submission, from, warmId, agent: choice?.agent ?? "claude" })
        }
      />
    </NewAppChoiceContext>
  );
}

function NewThreadPending() {
  return <WorkspaceView project={null} loading />;
}
