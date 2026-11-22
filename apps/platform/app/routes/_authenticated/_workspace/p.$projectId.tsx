import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, notFound, useRouter, useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { z } from "zod";

import { TaskConversationSkeleton, VoiceSkeleton } from "@/components/route-skeletons";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { VoiceModeView } from "@/features/voice/components/voice-mode-view";
import { latestExposedApp } from "@/features/voice/voice-mode";
import { useVoicePreference, VOICE_MODE_KEY } from "@/features/voice/voice-session";
import {
  ChatActionError,
  useProjectChat,
  type ComposerSubmission,
} from "@/features/workspace/chat";
import { AppHeader } from "@/features/workspace/components/app-header";
import type { Delivery } from "@/features/workspace/components/transcript";
import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import type { ProjectStatus, ProjectView } from "@/features/workspace/model";
import { projectQueryOptions } from "@/features/workspace/queries";
import { laneStatus } from "@/features/workspace/race";
import { useOpeningMessage } from "@/features/workspace/send";

/** `?voice=true` shows the app as voice mode's one screen instead of the transcript. */
const projectSearch = z.object({ voice: z.boolean().optional().catch(undefined) });

export const Route = createFileRoute("/_authenticated/_workspace/p/$projectId")({
  validateSearch: projectSearch,
  loader: async ({ context, params }) => {
    // A malformed id is a missing thread, not a failed load.
    if (!z.uuid().safeParse(params.projectId).success) throw notFound();
    const project = await context.queryClient.ensureQueryData(
      projectQueryOptions(params.projectId),
    );
    if (!project) throw notFound();
  },
  component: ProjectPage,
  pendingComponent: ProjectPending,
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

function ProjectPending() {
  const voice = useSearch({ strict: false, select: (search) => search.voice === true });
  return voice ? <VoiceSkeleton /> : <TaskConversationSkeleton />;
}

function ProjectPage() {
  const { projectId } = Route.useParams();
  const { voice } = Route.useSearch();
  return <ProjectChat key={projectId} projectId={projectId} voice={voice === true} />;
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

/** The model and effort a follow-up keeps: the newest turn's, else the first message's. */
function followUpChoice(
  chat: Chat,
  first: ReturnType<typeof useOpeningMessage>,
  agent: ProjectView["agent"],
) {
  const latest = chat.turns?.at(-1);
  const model = latest?.model ?? first?.submission.model;
  return {
    // Claude's model alias is "default"; Codex without a model uses its own default.
    model: model ?? (agent === "claude" ? "default" : undefined),
    effort: latest?.effort ?? first?.submission.effort,
  };
}

/** Voice mode on an app: the same journal, stream and chat actions as the transcript. */
function ProjectVoice({
  project,
  chat,
  first,
  canAct,
  starting,
}: {
  project: ProjectView;
  chat: Chat;
  first: ReturnType<typeof useOpeningMessage>;
  canAct: boolean;
  starting: boolean;
}) {
  const navigate = Route.useNavigate();
  const [, setVoiceMode] = useVoicePreference(VOICE_MODE_KEY);
  const turns = chat.turns ?? [];
  const delivery = messageDelivery(first, chat);
  const exposed = latestExposedApp(turns);
  const actions = chatActions(chat, canAct);
  const leave = () => void navigate({ search: (search) => ({ ...search, voice: undefined }) });
  return (
    <section aria-label="App" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <AppHeader
        title={project.title}
        status={starting ? "starting" : laneStatus(turns.at(-1), project)}
      />
      <VoiceModeView
        agent={project.agent}
        lanes={[{ agent: project.agent, turns, queued: chat.queued ?? null }]}
        deliveries={delivery ? [{ delivery }] : []}
        connected={chat.connection === "connected"}
        starting={starting}
        previews={
          exposed ? [{ projectId: project.id, title: exposed.title, agent: project.agent }] : []
        }
        stopping={actions.stopping}
        onSend={
          actions.onSend &&
          ((prompt) =>
            chat.action.mutate({
              action: "send",
              prompt,
              ...followUpChoice(chat, first, project.agent),
            }))
        }
        onStop={actions.onStop}
        onEnd={() => {
          setVoiceMode(false);
          leave();
        }}
        onTypeInstead={leave}
      />
    </section>
  );
}

function ProjectChat({ projectId, voice }: { projectId: string; voice: boolean }) {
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
  if (voice)
    return (
      <ProjectVoice
        project={project}
        chat={chat}
        first={first}
        canAct={canAct}
        starting={starting && !first?.error}
      />
    );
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
