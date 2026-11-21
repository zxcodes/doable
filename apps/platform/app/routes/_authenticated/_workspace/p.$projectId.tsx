import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { useEffect } from "react";
import { z } from "zod";

import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import {
  workbenchTabs,
  workspacePhase,
  type TurnView,
  type WorkbenchTab,
} from "@/features/workspace/model";
import {
  changesQueryOptions,
  filesQueryOptions,
  logsQueryOptions,
  projectQueryOptions,
  projectsQueryOptions,
  revisionsQueryOptions,
  turnsQueryOptions,
} from "@/features/workspace/queries";
import { useDelivery, useSendPending, useSendPrompt } from "@/features/workspace/send";

const searchSchema = z.object({
  dock: z.enum(workbenchTabs).optional().catch(undefined),
  revision: z.int().min(1).optional().catch(undefined),
  /** The file open in Files, relative to the sandbox root. */
  file: z.string().min(1).max(4000).optional().catch(undefined),
});

export const Route = createFileRoute("/_authenticated/_workspace/p/$projectId")({
  params: { parse: ({ projectId }) => ({ projectId: z.uuid().parse(projectId) }) },
  validateSearch: searchSchema,
  loader: async ({ context, params }) => {
    const { queryClient } = context;
    const [project] = await Promise.all([
      queryClient.ensureQueryData(projectQueryOptions(params.projectId)),
      queryClient.ensureQueryData(turnsQueryOptions(params.projectId)),
      queryClient.ensureQueryData(revisionsQueryOptions(params.projectId)),
    ]);
    if (!project) throw notFound();
  },
  component: ProjectPage,
  pendingComponent: ProjectPending,
});

const unavailable = { state: "unavailable" } as const;

/** Files, Changes and Logs, read only while their tab is open. */
function useWorkbenchData(
  projectId: string,
  turns: TurnView[],
  search: { dock: WorkbenchTab; revision?: number; file?: string },
) {
  const last = turns.at(-1);
  // Changes and Logs follow the picked revision, else the newest finished turn (failed included).
  const inspected =
    search.revision ?? (last && last.status !== "running" ? turns.length : undefined);
  const files = useQuery({
    ...filesQueryOptions(projectId, search.file),
    enabled: search.dock === "files",
  });
  const changes = useQuery({
    ...changesQueryOptions(projectId, inspected ?? 0),
    enabled: search.dock === "changes" && inspected !== undefined,
  });
  const log = useQuery({
    ...logsQueryOptions(projectId, inspected ?? 0),
    enabled: search.dock === "logs" && inspected !== undefined,
  });
  // A failed read shows the pane's unavailable state rather than a skeleton forever.
  return {
    files: files.isError ? unavailable : files.data,
    changes: changes.isError || inspected === undefined ? unavailable : changes.data,
    log: log.isError || inspected === undefined ? unavailable : log.data,
  };
}

function ProjectPage() {
  const { projectId } = Route.useParams();
  const { dock = "preview", revision, file } = Route.useSearch();
  const navigate = Route.useNavigate();
  const client = useQueryClient();
  const sending = useSendPending();
  const project = useQuery(projectQueryOptions(projectId)).data ?? null;
  const turns =
    useQuery({
      ...turnsQueryOptions(projectId),
      enabled: !sending,
      refetchInterval: (query) => (query.state.data?.at(-1)?.status === "running" ? 1500 : false),
    }).data ?? [];
  const revisions = useQuery(revisionsQueryOptions(projectId)).data ?? [];
  const send = useSendPrompt();
  const delivery = useDelivery(projectId);
  const phase = workspacePhase(project, turns);
  const last = turns.at(-1);
  const finishedTurnId = last?.status !== "running" ? last?.id : undefined;
  useEffect(() => {
    if (!finishedTurnId) return;
    // A reload has no live stream to refresh the preview and project summaries at completion.
    void client.invalidateQueries({
      queryKey: projectQueryOptions(projectId).queryKey,
      exact: true,
    });
    void client.invalidateQueries({ queryKey: revisionsQueryOptions(projectId).queryKey });
    void client.invalidateQueries({ queryKey: projectsQueryOptions().queryKey, exact: true });
  }, [client, finishedTurnId, projectId]);
  // Revisions number every turn, so a running or failed turn's number is its position.
  const pendingRevision =
    phase === "working" || phase === "waking" || phase === "failed" ? turns.length : undefined;
  const sendable = !sending && last?.status !== "running";
  const workbenchData = useWorkbenchData(projectId, turns, { dock, revision, file });

  return (
    <WorkspaceView
      project={project}
      turns={turns}
      phase={phase}
      loading={false}
      delivery={delivery}
      onSend={sendable ? (prompt) => send.mutate({ projectId, prompt }) : undefined}
      // Stopping a turn is not implemented on the server yet.
      onStop={undefined}
      onRetry={
        sendable && last?.status === "failed"
          ? (turn) => send.mutate({ projectId, prompt: turn.prompt })
          : undefined
      }
      workbench={{
        tab: dock,
        onTab: (tab) =>
          void navigate({ search: (prev) => ({ ...prev, dock: tab }), replace: true }),
        revisions,
        revision,
        onRevision: (number) =>
          void navigate({ search: (prev) => ({ ...prev, revision: number }), replace: true }),
        pendingRevision,
        ...workbenchData,
        onOpenFile: (path) =>
          void navigate({ search: (prev) => ({ ...prev, file: path }), replace: true }),
      }}
    />
  );
}

const noop = () => {};

function ProjectPending() {
  return (
    <WorkspaceView
      project={null}
      turns={[]}
      phase="published"
      loading
      workbench={{ tab: "preview", onTab: noop, revisions: [], onRevision: noop, onOpenFile: noop }}
    />
  );
}
