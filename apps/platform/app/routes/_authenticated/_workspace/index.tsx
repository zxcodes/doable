import { createFileRoute } from "@tanstack/react-router";

import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import { useDelivery, useSendPending, useSendPrompt } from "@/features/workspace/send";

export const Route = createFileRoute("/_authenticated/_workspace/")({
  component: NewThread,
  pendingComponent: NewThreadPending,
});

function NewThread() {
  const send = useSendPrompt();
  const sending = useSendPending();
  const delivery = useDelivery();
  return (
    <WorkspaceView
      project={null}
      loading={false}
      delivery={delivery}
      onSend={sending ? undefined : (prompt, onSuccess) => send.mutate({ prompt }, { onSuccess })}
    />
  );
}

function NewThreadPending() {
  return <WorkspaceView project={null} loading />;
}
