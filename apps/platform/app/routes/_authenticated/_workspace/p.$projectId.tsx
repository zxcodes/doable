import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";

import { useProjectChat } from "@/features/workspace/chat";
import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import { projectQueryOptions } from "@/features/workspace/queries";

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

function ProjectChat({ projectId }: { projectId: string }) {
  const { data: project } = useSuspenseQuery({
    ...projectQueryOptions(projectId),
    refetchInterval: (query) => (query.state.data?.status === "limited" ? 3000 : false),
  });
  const { turns, queued, queuedChoice, connection, action } = useProjectChat(projectId);
  if (!project) throw notFound();
  const canAct = connection === "connected" && !action.isPending;
  const input = action.variables;
  const failure = action.error?.message;
  return (
    <WorkspaceView
      project={project}
      turns={turns}
      connection={connection}
      loading={connection === "loading"}
      queued={queued}
      queueError={input?.action === "edit" || input?.action === "remove" ? failure : undefined}
      delivery={
        input?.action === "send" && failure
          ? { prompt: input.prompt, state: "failed", error: failure }
          : undefined
      }
      error={
        connection === "unavailable"
          ? "This conversation is unavailable."
          : input?.action === "stop"
            ? failure
            : undefined
      }
      onSend={
        canAct
          ? (submission, onSuccess) =>
              action.mutate({ action: "send", ...submission }, { onSuccess })
          : undefined
      }
      onEdit={
        canAct && queued !== null
          ? (prompt, onSuccess) =>
              action.mutate({ action: "edit", ...queuedChoice, prompt }, { onSuccess })
          : undefined
      }
      onRemove={canAct && queued !== null ? () => action.mutate({ action: "remove" }) : undefined}
      onStop={canAct ? () => action.mutate({ action: "stop" }) : undefined}
    />
  );
}

function ProjectPending() {
  return <WorkspaceView project={null} loading />;
}
