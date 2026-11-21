import { createFileRoute } from "@tanstack/react-router";
import { useRef } from "react";

import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import { useSendPrompt } from "@/features/workspace/send";

export const Route = createFileRoute("/_authenticated/_workspace/")({
  component: NewThread,
  pendingComponent: NewThreadPending,
});

function NewThread() {
  const send = useSendPrompt();
  const warmId = useRef<string>(undefined);
  function warm(draft: string) {
    if (warmId.current || !draft.trim()) return;
    warmId.current = crypto.randomUUID();
    void fetch("/api/projects/warm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ warmId: warmId.current }),
    }).catch(() => {});
  }
  return (
    <WorkspaceView
      project={null}
      loading={false}
      delivery={
        send.error && send.variables
          ? { ...send.variables.submission, state: "failed", error: send.error.message }
          : undefined
      }
      onDraftChange={warm}
      onLaunch={
        send.isPending
          ? undefined
          : (submission, from) => send.mutate({ submission, from, warmId: warmId.current })
      }
    />
  );
}

function NewThreadPending() {
  return <WorkspaceView project={null} loading />;
}
