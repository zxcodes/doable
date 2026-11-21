import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, notFound, useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { z } from "zod";

import { TaskConversationSkeleton } from "@/components/route-skeletons";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import {
  ChatActionError,
  useProjectChat,
  type ComposerSubmission,
} from "@/features/workspace/chat";
import { AppHeader } from "@/features/workspace/components/app-header";
import type { Delivery } from "@/features/workspace/components/transcript";
import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import type { ProjectStatus } from "@/features/workspace/model";
import { projectQueryOptions } from "@/features/workspace/queries";
import { useOpeningMessage } from "@/features/workspace/send";

export const Route = createFileRoute("/_authenticated/_workspace/p/$projectId")({
  loader: async ({ context, params }) => {
    // A malformed id is a missing thread, not a failed load.
    if (!z.uuid().safeParse(params.projectId).success) throw notFound();
    const project = await context.queryClient.ensureQueryData(
      projectQueryOptions(params.projectId),
    );
    if (!project) throw notFound();
  },
  component: ProjectPage,
  pendingComponent: TaskConversationSkeleton,
  errorComponent: ThreadLoadError,
  notFoundComponent: ThreadMissing,
});

/** The panel when the app cannot be shown: the bar (sidebar toggle) above a recovery state. */
function ThreadRecovery({ children }: { children: ReactNode }) {
  return (
    <section aria-label="App" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <AppHeader />
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}

function ThreadLoadError() {
  const router = useRouter();
  return (
    <ThreadRecovery>
      <Empty role="alert">
        <EmptyHeader>
          <EmptyDescription>Couldn't open this app.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={() => void router.invalidate()}>
            Retry
          </Button>
        </EmptyContent>
      </Empty>
    </ThreadRecovery>
  );
}

function ThreadMissing() {
  return (
    <ThreadRecovery>
      <Empty role="alert">
        <EmptyHeader>
          <EmptyDescription>
            This app is no longer accessible. Start a new app to continue.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button asChild variant="outline">
            <Link to="/">New app</Link>
          </Button>
        </EmptyContent>
      </Empty>
    </ThreadRecovery>
  );
}

function ProjectPage() {
  const { projectId } = Route.useParams();
  return <ProjectChat key={projectId} projectId={projectId} />;
}

type Chat = ReturnType<typeof useProjectChat>;

/**
 * The owner's newest send on its own bubble: pending until the journal echoes it as a turn (or
 * queues it), failed with Retry and Discard. A first message whose delivery failed is
 * unconfirmed, with Retry.
 */
function messageDelivery(
  first: ReturnType<typeof useOpeningMessage>,
  chat: Pick<Chat, "action" | "turns" | "queued" | "connection">,
): Delivery | undefined {
  const { action } = chat;
  const input = action.variables;
  if (input?.action === "send") {
    const { action: _send, ...submission } = input;
    if (action.isError)
      return {
        ...submission,
        state: "failed",
        error: action.error.message,
        refused: action.error instanceof ChatActionError && action.error.refused,
        retry: chat.connection === "connected" ? () => action.mutate(input) : undefined,
        discard: () => action.reset(),
      };
    const echoed = (chat.turns?.length ?? 0) > (action.context?.turns ?? 0) || chat.queued !== null;
    if (action.isPending || (action.isSuccess && !echoed))
      return { ...submission, state: "sending" };
  }
  if (!first) return undefined;
  return first.error
    ? { ...first.submission, state: "unconfirmed", error: first.error, retry: first.retry }
    : { ...first.submission, state: "sending" };
}

function refreshInterval(status: ProjectStatus | undefined) {
  if (status === "starting") return 1500;
  return status === "limited" ? 3000 : false;
}

function chatError(connection: string | undefined, action: Chat["action"]) {
  if (connection === "unavailable") return "This conversation is unavailable.";
  return action.variables?.action === "stop" ? action.error?.message : undefined;
}

/** What the owner can do in the thread right now; each is absent while it cannot run. */
function chatActions(chat: Chat, canAct: boolean) {
  const { action, queued, queuedChoice } = chat;
  const canEditQueue = canAct && queued !== null;
  const input = action.variables;
  return {
    onSend: canAct
      ? (submission: ComposerSubmission, onSuccess: () => void) =>
          action.mutate({ action: "send", ...submission }, { onSuccess })
      : undefined,
    onEdit: canEditQueue
      ? (prompt: string, onSuccess: () => void) =>
          action.mutate({ action: "edit", ...queuedChoice, prompt }, { onSuccess })
      : undefined,
    onRemove: canEditQueue ? () => action.mutate({ action: "remove" }) : undefined,
    onStop: canAct ? () => action.mutate({ action: "stop" }) : undefined,
    stopping: action.isPending && input?.action === "stop",
    submitting: action.isPending && input?.action === "send",
    queueError:
      input?.action === "edit" || input?.action === "remove" ? action.error?.message : undefined,
  };
}

function ProjectChat({ projectId }: { projectId: string }) {
  const { data: project } = useSuspenseQuery({
    ...projectQueryOptions(projectId),
    refetchInterval: (query) => refreshInterval(query.state.data?.status),
  });
  const chat = useProjectChat(projectId, project?.status === "starting");
  const opening = useOpeningMessage(projectId);
  if (!project) throw notFound();
  const { turns, connection } = chat;
  const first = turns?.length ? undefined : opening;
  // A stopped sandbox starts again when the thread reopens; its journal is readable only then.
  const starting = project.status === "starting" || connection === "starting";
  const canAct = connection === "connected" && !chat.action.isPending && (!first || !!first.error);
  return (
    <WorkspaceView
      project={project}
      turns={turns}
      connection={connection === "starting" ? "loading" : connection}
      loading={connection === "loading"}
      starting={starting && !first?.error}
      sandboxStarting={starting}
      composerFrom={first?.from}
      queued={chat.queued}
      previewError={chat.previewError}
      delivery={messageDelivery(first, chat)}
      error={chatError(connection, chat.action)}
      {...chatActions(chat, canAct)}
    />
  );
}
