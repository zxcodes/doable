import { createFileRoute } from "@tanstack/react-router";

import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import { useSendPrompt } from "@/features/workspace/send";

export const Route = createFileRoute("/_authenticated/_workspace/")({
  component: NewThread,
  pendingComponent: NewThreadPending,
});

function NewThread() {
  const send = useSendPrompt();
  return (
    <WorkspaceView
      project={null}
      loading={false}
      delivery={
        send.error && send.variables
          ? { ...send.variables.submission, state: "failed", error: send.error.message }
          : undefined
      }
      onLaunch={
        send.isPending ? undefined : (submission, from) => send.mutate({ submission, from })
      }
    />
  );
}

function NewThreadPending() {
  return <WorkspaceView project={null} loading />;
}
