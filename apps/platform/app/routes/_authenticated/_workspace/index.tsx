import { useMutation } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";

import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import { NewAppChoiceContext, type NewAppChoice } from "@/features/workspace/new-app-choice";
import { useSendPrompt, useStartRace } from "@/features/workspace/send";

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
  const race = useStartRace();
  const warmId = useWarmProject();
  // The composer's agent and model choice (or both, side by side); the agent is fixed when the
  // app is created.
  const [choice, setChoice] = useState<NewAppChoice>();
  const sendInput = send.variables;
  const raceInput = race.variables;
  const failed =
    send.error && sendInput
      ? { submission: sendInput.submission, error: send.error, retry: () => send.mutate(sendInput) }
      : race.error && raceInput
        ? {
            submission: raceInput.submission,
            error: race.error,
            retry: () => race.mutate(raceInput),
          }
        : undefined;
  return (
    <NewAppChoiceContext value={{ choice, setChoice }}>
      <WorkspaceView
        project={null}
        loading={false}
        delivery={
          failed
            ? {
                ...failed.submission,
                state: "unconfirmed",
                error: failed.error.message,
                retry: failed.retry,
              }
            : undefined
        }
        onLaunch={
          send.isPending || race.isPending
            ? undefined
            : (submission, from) => {
                if (choice?.agent === "both") {
                  send.reset();
                  race.mutate({ submission, from, warmId, choice });
                } else {
                  race.reset();
                  send.mutate({ submission, from, warmId, agent: choice?.agent ?? "claude" });
                }
              }
        }
      />
    </NewAppChoiceContext>
  );
}

function NewThreadPending() {
  return <WorkspaceView project={null} loading />;
}
