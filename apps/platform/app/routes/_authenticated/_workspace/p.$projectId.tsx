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
  owedOpening,
  sandboxBusy,
  useProjectChat,
  type ComposerSubmission,
} from "@/features/workspace/chat";
import { AppHeader } from "@/features/workspace/components/app-header";
import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import { useMessageDeliveries, type KeyedDelivery } from "@/features/workspace/deliveries";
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

function refreshInterval(status: ProjectStatus | undefined) {
  if (status === "starting") return 1500;
  return status === "limited" ? 3000 : false;
}

function chatError(connection: string | undefined, action: Chat["action"], busy = false) {
  if (connection === "unavailable") return "This conversation is unavailable.";
  if (action.variables?.action === "stop" && action.error) return action.error.message;
  // Every sandbox slot is busy and no message carries it: say so until a start succeeds.
  return busy ? sandboxBusy : undefined;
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
  deliveries,
  canAct,
  starting,
}: {
  project: ProjectView;
  chat: Chat;
  first: ReturnType<typeof useOpeningMessage>;
  deliveries: readonly KeyedDelivery[];
  canAct: boolean;
  starting: boolean;
}) {
  const navigate = Route.useNavigate();
  const [, setVoiceMode] = useVoicePreference(VOICE_MODE_KEY);
  const turns = chat.turns ?? [];
  const exposed = latestExposedApp(turns);
  const actions = chatActions(chat, canAct);
  const leave = () => void navigate({ search: (search) => ({ ...search, voice: undefined }) });
  return (
    <section aria-label="App" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <AppHeader
        title={project.title}
        status={{
          agent: project.agent,
          status: starting ? "starting" : laneStatus(turns.at(-1), project),
        }}
      />
      <VoiceModeView
        agent={project.agent}
        lanes={[{ agent: project.agent, turns, queued: chat.queued ?? null }]}
        deliveries={deliveries}
        connected={chat.connection === "connected"}
        starting={starting}
        error={chatError(chat.connection, chat.action, chat.busy && !first?.error)}
        previews={
          exposed
            ? [
                {
                  projectId: project.id,
                  title: exposed.title,
                  agent: project.agent,
                  exposedAt: exposed.exposedAt,
                },
              ]
            : []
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
  const first = owedOpening(useOpeningMessage(projectId), chat.turns ?? []);
  const deliveries = useMessageDeliveries(projectId, chat, first);
  if (!project) throw notFound();
  const { turns, connection } = chat;
  // A stopped sandbox starts again when the thread reopens; its journal is readable only then.
  const starting = project.status === "starting" || connection === "starting";
  const canAct = connection === "connected" && !chat.action.isPending && (!first || !!first.error);
  if (voice)
    return (
      <ProjectVoice
        project={project}
        chat={chat}
        first={first}
        deliveries={deliveries}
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
      // The composer flies in only while the first message is being delivered.
      composerFrom={first?.status === "pending" ? first.from : undefined}
      queued={chat.queued}
      previewError={chat.previewError}
      deliveries={deliveries}
      error={chatError(connection, chat.action, chat.busy && !first?.error)}
      {...chatActions(chat, canAct)}
    />
  );
}
