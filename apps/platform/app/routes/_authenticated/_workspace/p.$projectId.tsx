import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";

import { useProjectChat, type ChatAction } from "@/features/workspace/chat";
import type { Delivery } from "@/features/workspace/components/transcript";
import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import type { ProjectStatus } from "@/features/workspace/model";
import { projectQueryOptions } from "@/features/workspace/queries";
import { useOpeningMessage } from "@/features/workspace/send";

export const Route = createFileRoute("/_authenticated/_workspace/p/$projectId")({
  params: { parse: ({ projectId }) => ({ projectId: z.uuid().parse(projectId) }) },
  loader: async ({ context, params }) => {
    const project = await context.queryClient.ensureQueryData(
      projectQueryOptions(params.projectId),
    );
    if (!project) throw notFound();
  },
  component: ProjectPage,
  pendingComponent: ProjectPending,
});

function ProjectPage() {
  const { projectId } = Route.useParams();
  return <ProjectChat key={projectId} projectId={projectId} />;
}

function messageDelivery(
  first: ReturnType<typeof useOpeningMessage>,
  input: ChatAction | undefined,
  failure: string | undefined,
): Delivery | undefined {
  if (input?.action === "send" && failure) return { ...input, state: "failed", error: failure };
  if (!first) return undefined;
  return first.error
    ? { ...first.submission, state: "failed", error: first.error }
    : { ...first.submission, state: "sending" };
}

function refreshInterval(status: ProjectStatus | undefined) {
  if (status === "starting") return 1500;
  return status === "limited" ? 3000 : false;
}

function chatError(
  connection: string | undefined,
  action: ChatAction | undefined,
  failure?: string,
) {
  if (connection === "unavailable") return "This conversation is unavailable.";
  return action?.action === "stop" ? failure : undefined;
}

function ProjectChat({ projectId }: { projectId: string }) {
  const { data: project } = useSuspenseQuery({
    ...projectQueryOptions(projectId),
    refetchInterval: (query) => refreshInterval(query.state.data?.status),
  });
  const starting = project?.status === "starting";
  const { turns, queued, queuedChoice, connection, action } = useProjectChat(projectId, starting);
  const opening = useOpeningMessage(projectId);
  if (!project) throw notFound();
  const first = turns?.length ? undefined : opening;
  const canAct = connection === "connected" && !action.isPending && (!first || !!first.error);
  const canEditQueue = canAct && queued !== null;
  const input = action.variables;
  const failure = action.error?.message;
  return (
    <WorkspaceView
      project={project}
      turns={turns}
      connection={connection}
      loading={connection === "loading"}
      starting={starting && !first?.error}
      composerFrom={first?.from}
      queued={queued}
      queueError={input?.action === "edit" || input?.action === "remove" ? failure : undefined}
      delivery={messageDelivery(first, input, failure)}
      error={chatError(connection, input, failure)}
      onSend={
        canAct
          ? (submission, onSuccess) =>
              action.mutate({ action: "send", ...submission }, { onSuccess })
          : undefined
      }
      onEdit={
        canEditQueue
          ? (prompt, onSuccess) =>
              action.mutate({ action: "edit", ...queuedChoice, prompt }, { onSuccess })
          : undefined
      }
      onRemove={canEditQueue ? () => action.mutate({ action: "remove" }) : undefined}
      onStop={canAct ? () => action.mutate({ action: "stop" }) : undefined}
    />
  );
}

function ProjectPending() {
  return <WorkspaceView project={null} loading />;
}
