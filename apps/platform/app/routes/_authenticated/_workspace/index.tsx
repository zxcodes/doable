import { createFileRoute } from "@tanstack/react-router";

import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import { useDelivery, useSendPending, useSendPrompt } from "@/features/workspace/send";

export const Route = createFileRoute("/_authenticated/_workspace/")({
  component: NewThread,
  pendingComponent: NewThreadPending,
});

const noop = () => {};

function NewThread() {
  const send = useSendPrompt();
  const sending = useSendPending();
  const delivery = useDelivery();
  return (
    <WorkspaceView
      project={null}
      turns={[]}
      phase="empty"
      loading={false}
      delivery={delivery}
      onSend={sending ? undefined : (prompt) => send.mutate({ prompt })}
      workbench={{
        tab: "preview",
        onTab: noop,
        revisions: [],
        onRevision: noop,
        onOpenFile: noop,
      }}
    />
  );
}

function NewThreadPending() {
  return (
    <WorkspaceView
      project={null}
      turns={[]}
      phase="empty"
      loading
      workbench={{ tab: "preview", onTab: noop, revisions: [], onRevision: noop, onOpenFile: noop }}
    />
  );
}
