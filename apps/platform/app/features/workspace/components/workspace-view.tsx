import { BubbleChatIcon, GlobeIcon, PanelRightIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import {
  previewFixPrompt,
  type ChatTurn,
  type ComposerSubmission,
  type PreviewError,
} from "../chat";
import { useOnline } from "../connection-state";
import type { KeyedDelivery } from "../deliveries";
import type { ProjectStatus, ProjectView } from "../model";
import { NewAppChoiceContext } from "../new-app-choice";
import { sessionQueryOptions } from "../queries";
import { initialStageView, useWorkspaceShell } from "../shell-context";
import { workbenchQueries, workbenchVersion } from "../workbench.queries";
import { AppHeader } from "./app-header";
import { Composer } from "./composer";
import { ConnectionGlyph } from "./connection-glyph";
import { RecentApps } from "./recent-apps";
import { TaskMenu } from "./task-menu";
import { TaskShip } from "./task-ship";
import { Transcript, TranscriptSkeleton, TranscriptStart, type Delivery } from "./transcript";
import { Workbench, type AppError } from "./workbench";

function journalPhase(
  turn: ChatTurn | undefined,
  project: ProjectView | null,
): ProjectStatus | undefined {
  if (!turn) return project?.status;
  const status = turn.outcome?.status ?? "working";
  return status === "limited" ? (project?.status === "limited" ? "limited" : "ready") : status;
}

/** The messages the transcript owes a state: the app page's list, or the new-app page's one. */
function viewDeliveries(props: WorkspaceViewProps): readonly KeyedDelivery[] {
  if (props.deliveries) return props.deliveries;
  return props.delivery ? [{ key: "delivery", delivery: props.delivery }] : [];
}

/** A message on its way: sent, and not yet a turn (or the queue) in the journal. */
const sendingPrompt = (props: WorkspaceViewProps, prompt?: string) =>
  viewDeliveries(props).some(
    ({ delivery }) =>
      delivery.state === "sending" && (prompt === undefined || delivery.prompt === prompt),
  );

/** A one-click message (Ship, Fix it): it waits for the same things a message does. */
function messageAction(
  props: WorkspaceViewProps,
  latest: ChatTurn | undefined,
  phase: ProjectStatus | undefined,
) {
  const send = props.onSend;
  const reason =
    phase === "limited"
      ? "Available when the provider limit resets"
      : (latest && !latest.outcome) || sendingPrompt(props)
        ? "Available when the agent finishes this turn"
        : props.queued != null
          ? "Available when the queue is empty"
          : !send
            ? "Available once the conversation is connected"
            : undefined;
  if (reason || !send) return { reason };
  return {
    send: (prompt: string, onSent: () => void) =>
      send({ prompt, model: latest?.model, effort: latest?.effort }, onSent),
  };
}

/** The stage's "Fix it" notice for the current dev-server error (DESIGN.md "Stage"). */
function previewAppError(
  props: WorkspaceViewProps,
  latest: ChatTurn | undefined,
  action: ReturnType<typeof messageAction>,
): AppError | undefined {
  const error = props.previewError;
  if (!error) return undefined;
  const send = action.send;
  const prompt = previewFixPrompt(error);
  return {
    summary: error.summary,
    // Only this error's own Fix it send, or a running turn, reads "Fixing".
    fixing: sendingPrompt(props, prompt) || (!!latest && !latest.outcome),
    reason: action.reason,
    onFix: send && (() => send(prompt, () => {})),
  };
}

const desktopQuery = "(min-width: 48rem)";
function subscribeToDesktop(notify: () => void) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}
const desktopSnapshot = () => window.matchMedia(desktopQuery).matches;
const serverDesktopSnapshot = () => false;

type WorkspaceViewProps = {
  /** Null on the new-app page. */
  project: ProjectView | null;
  turns?: ChatTurn[];
  /** The transcript and workbench are still loading. */
  loading: boolean;
  /** The transcript shows the start-up progress. */
  starting?: boolean;
  /** The sandbox itself is starting, so the stage cannot read it yet. */
  sandboxStarting?: boolean;
  composerFrom?: { left: number; top: number };
  onLaunch?: (input: ComposerSubmission, from?: { left: number; top: number }) => void;
  onDraftChange?: (draft: string) => void;
  /** The new-app page's one message; the app page passes `deliveries`. */
  delivery?: Delivery;
  deliveries?: readonly KeyedDelivery[];
  queued?: string | null;
  queueError?: string;
  /** The dev-server error the journal shows, until it clears. */
  previewError?: PreviewError | null;
  error?: string;
  connection?: "loading" | "connected" | "reconnecting" | "unavailable";
  onSend?: (input: ComposerSubmission, onSuccess: () => void) => void;
  onStop?: () => void;
  /** A stop or send is in flight (the thread page's mutation owns it). */
  stopping?: boolean;
  submitting?: boolean;
  onEdit?: (prompt: string, onSuccess: () => void) => void;
  onRemove?: () => void;
  /** The new-app page's Voice mode switch, top right of the content. */
  voiceSwitch?: ReactNode;
  /** Voice mode, in place of the hero and its composer. */
  voice?: ReactNode;
};

function ThreadTranscript({
  onEditMessage,
  onPreview,
  ...props
}: WorkspaceViewProps & { onEditMessage: (prompt: string) => void; onPreview?: () => void }) {
  const { project, turns = [], loading, starting, error, queued, onSend } = props;
  const deliveries = viewDeliveries(props);
  if (loading && !starting && !deliveries.length) return <TranscriptSkeleton />;
  if (!turns.length && !deliveries.length && !error && !starting) return <TranscriptStart />;
  return (
    <Transcript
      turns={turns}
      preview={project && onPreview ? { projectId: project.id, open: onPreview } : undefined}
      repository={project?.repository}
      repositorySha={project?.repositorySha}
      limit={journalPhase(turns.at(-1), project) === "limited" ? project?.limit : undefined}
      deliveries={deliveries}
      starting={starting}
      error={error}
      onRetry={onSend && queued == null ? (input) => onSend(input, () => {}) : undefined}
      onAnswer={onSend && queued == null ? (input) => onSend(input, () => {}) : undefined}
      onEditMessage={onEditMessage}
    />
  );
}

function useComposerPlacement(composerFrom: WorkspaceViewProps["composerFrom"]) {
  const placement = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = placement.current;
    if (!element || !composerFrom || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    const end = element.getBoundingClientRect();
    const animation = element.animate(
      [
        {
          transform: `translate(${composerFrom.left - end.left}px, ${composerFrom.top - end.top}px)`,
        },
        { transform: "translate(0, 0)" },
      ],
      { duration: 250, easing: getComputedStyle(element).getPropertyValue("--ease-out").trim() },
    );
    return () => animation.cancel();
  }, [composerFrom]);
  return placement;
}

function WorkspaceComposer({
  props,
  restoredDraft,
  latest,
  placement,
}: {
  props: WorkspaceViewProps;
  /** Where the composer sits, so a starter prompt can focus it. */
  placement: ReturnType<typeof useComposerPlacement>;
  /** A message that was not sent, put back by Edit message, until it is sent. */
  restoredDraft: RestoredDraft;
  latest: ChatTurn | undefined;
}) {
  const { project, onLaunch } = props;
  const first = viewDeliveries(props)[0]?.delivery;
  return (
    <div ref={placement} className="shrink-0">
      <Composer
        key={restoredDraft.draft?.key ?? 0}
        initialDraft={restoredDraft.draft?.text ?? ""}
        agent={project?.agent}
        stopping={props.stopping}
        submitting={props.submitting}
        placeholder={project ? "Ask for a change." : "Describe the app you want."}
        busy={!!latest && !latest.outcome}
        currentModel={latest?.model ?? first?.model}
        currentEffort={latest?.effort ?? first?.effort}
        queued={props.queued}
        queueError={props.queueError}
        onDraftChange={props.onDraftChange}
        onSend={
          onLaunch
            ? (input) => {
                restoredDraft.consume();
                onLaunch(input, placement.current?.getBoundingClientRect());
              }
            : props.onSend &&
              ((input, clear) => {
                // The message leaves the composer at once; a failed send keeps it on its own
                // bubble with Retry, Edit message and Discard.
                props.onSend?.(input, () => {});
                restoredDraft.consume();
                clear();
              })
        }
        onStop={props.onStop}
        onEdit={props.onEdit}
        onRemove={props.onRemove}
      />
    </div>
  );
}

type RestoredDraft = ReturnType<typeof useRestoredDraft>[0];

/**
 * A draft put into the composer from outside it: Edit message or a starter prompt. It fills the
 * composer once: sending it clears the text (keeping the key), so a later mount starts empty.
 */
function useRestoredDraft() {
  const [draft, setDraft] = useState<{ text: string; key: number } | null>(null);
  const restore = (text: string) => setDraft((current) => ({ text, key: (current?.key ?? 0) + 1 }));
  const consume = () => setDraft((current) => (current?.text ? { ...current, text: "" } : current));
  return [{ draft, consume }, restore] as const;
}

const starters = [
  {
    label: "Landing page for a café",
    prompt:
      "A landing page for a local café: a hero with the opening hours, a short menu with prices, a photo gallery and a map with the address.",
  },
  {
    label: "Habit tracker",
    prompt:
      "A habit tracker: add habits, tick them off each day, and see the current streak and a monthly calendar for each one. Keep the data in the browser.",
  },
  {
    label: "Pixel game",
    prompt:
      "A small pixel-art arcade game: tap or press Space to jump over obstacles, with a score counter and the best score saved in the browser.",
  },
  {
    label: "Event RSVP form",
    prompt:
      "An RSVP page for an event: the date, place and details at the top, a form for name, number of guests and dietary needs, and a confirmation after submitting.",
  },
  {
    label: "Personal portfolio",
    prompt:
      "A personal portfolio: a short intro, a grid of projects with images and links, an about section and a contact form.",
  },
] as const;

/** The new-app page (DESIGN.md "New app"): a centred hero with no stage. */
/** Who builds the new app, as the composer's picker chose it (Claude until it says otherwise). */
const builders = {
  claude: "Claude builds it in its own sandbox",
  codex: "Codex builds it in its own sandbox",
  both: "Claude and Codex each build it in their own sandbox",
} as const;

function NewAppView(props: WorkspaceViewProps) {
  const builder = builders[useContext(NewAppChoiceContext)?.choice?.agent ?? "claude"];
  const [restoredDraft, restoreDraft] = useRestoredDraft();
  const placement = useComposerPlacement(props.composerFrom);
  const composer = (
    <WorkspaceComposer
      props={props}
      restoredDraft={restoredDraft}
      latest={undefined}
      placement={placement}
    />
  );
  function pickStarter(prompt: string) {
    restoreDraft(prompt);
    // The composer remounts with the draft; put the caret after it.
    requestAnimationFrame(() => {
      const field = placement.current?.querySelector("textarea");
      field?.focus();
      field?.setSelectionRange(field.value.length, field.value.length);
    });
  }
  return (
    <section aria-label="New app" className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <AppHeader />
      {props.voiceSwitch ? (
        <div className="absolute top-0 right-0 z-10 flex h-(--header-height) items-center px-3.5">
          {props.voiceSwitch}
        </div>
      ) : null}
      {props.voice ? (
        <>
          <h1 className="sr-only">New app</h1>
          {props.voice}
        </>
      ) : viewDeliveries(props).length ? (
        <>
          <ThreadTranscript {...props} onEditMessage={restoreDraft} />
          {composer}
        </>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="mx-auto flex w-full max-w-column flex-1 flex-col justify-center gap-5 py-6">
            <h1 className="sr-only">New app</h1>
            <div className="flex flex-col gap-2 px-5 text-center">
              <h2 className="text-3xl font-medium tracking-tight">What are we building?</h2>
              <p className="text-sm text-muted-foreground">
                Describe an app. {builder} and you watch it in Preview.
              </p>
            </div>
            {composer}
            <div
              role="group"
              aria-label="Starter prompts"
              className="flex flex-wrap justify-center gap-2 px-2.5 md:px-5.5"
            >
              {starters.map((starter) => (
                <Button
                  key={starter.label}
                  variant="outline"
                  size="sm"
                  onClick={() => pickStarter(starter.prompt)}
                >
                  {starter.label}
                </Button>
              ))}
            </div>
            <RecentApps />
          </div>
        </div>
      )}
    </section>
  );
}

/** The newest exposed app recorded live in this session, by journal index. */
function liveExposure(turns: readonly ChatTurn[] | undefined) {
  let index: number | undefined;
  for (const turn of turns ?? [])
    for (const app of turn.exposedApps ?? []) if (app.live) index = app.index;
  return index;
}

/**
 * The chat header's stage toggle; a dot marks a running preview, or
 * an app error.
 */
function StageToggle({
  open,
  running,
  error,
  onToggle,
}: {
  open: boolean;
  running: boolean;
  error: boolean;
  onToggle: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="relative max-md:hidden"
          aria-pressed={open}
          onClick={onToggle}
        >
          <HugeiconsIcon icon={PanelRightIcon} strokeWidth={1.75} />
          <span className="sr-only">
            {error ? "Preview, app error" : running ? "Preview, app running" : "Preview"}
          </span>
          {error ? (
            <span
              aria-hidden
              className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-current text-danger"
            />
          ) : running ? (
            <span
              aria-hidden
              className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-current text-success"
            />
          ) : null}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{open ? "Hide preview" : "Show preview"}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The app page (DESIGN.md "Studio"): the chat, and the stage beside it once opened. The stage is
 * hidden by default and remembered per app for the session; on desktop it opens itself once when
 * the agent exposes the app live, and everywhere whenever the owner asks for Preview.
 */
function AppStudio({ project, ...props }: WorkspaceViewProps & { project: ProjectView }) {
  const desktop = useSyncExternalStore(subscribeToDesktop, desktopSnapshot, serverDesktopSnapshot);
  const { stageViews, setStageView } = useWorkspaceShell();
  const stageOpen = (stageViews[project.id] ?? initialStageView).open;
  const online = useOnline();
  const [restoredDraft, restoreDraft] = useRestoredDraft();
  const placement = useComposerPlacement(props.composerFrom);
  // The cached preview read, never fetched here: the stage polls it only while it is open.
  const running = !!useQuery({ ...workbenchQueries.preview(project.id, false) }).data?.url;
  const latest = props.turns?.at(-1);
  const phase = journalPhase(latest, project);
  const viewProps = { ...props, project };
  const ship = messageAction(viewProps, latest, phase);
  // Reviewer accounts have no GitHub account to ship to (the server never hands them a token).
  const reviewer = !!useQuery(sessionQueryOptions()).data?.reviewer;
  const appError = previewAppError(viewProps, latest, ship);
  const exposed = liveExposure(props.turns);
  useEffect(() => {
    // Follows the live journal stream: the first app exposed while the owner watches opens
    // Preview, once per app for the session; replayed records never do, and a close stands.
    if (exposed === undefined) return;
    setStageView(project.id, (view) => {
      if (view.autoOpened) return view;
      // Phones spend it without opening: it would swap the chat for Preview mid-turn.
      if (!desktop) return { ...view, autoOpened: true };
      // An open stage keeps the view the owner chose; a hidden one opens to Preview.
      if (view.open) return { ...view, autoOpened: true };
      return { ...view, autoOpened: true, open: true, tab: "preview" };
    });
  }, [desktop, exposed, project.id, setStageView]);
  const setOpen = (open: boolean) => setStageView(project.id, (view) => ({ ...view, open }));
  function openPreview() {
    setStageView(project.id, (view) => ({
      ...view,
      open: true,
      tab: "preview",
      previewRequest: view.previewRequest + 1,
    }));
  }
  const pane = stageOpen ? "stage" : "chat";
  const chat = (
    <section
      aria-label="Conversation"
      className={cn(
        "flex h-full min-h-0 min-w-0 flex-1 flex-col",
        pane === "stage" && "max-md:h-auto max-md:flex-none",
      )}
    >
      <AppHeader
        title={project.title}
        status={phase ? { agent: project.agent, status: phase } : undefined}
      >
        <ConnectionGlyph online={online} streamLost={props.connection === "reconnecting"} />
        <TaskShip
          projectId={project.id}
          repository={project.repository}
          onSend={reviewer ? undefined : ship.send}
          disabledReason={reviewer ? "Reviewer accounts can't ship to GitHub" : ship.reason}
        />
        <TaskMenu repository={project.repository} />
        <StageToggle
          open={stageOpen}
          running={running}
          error={!!appError}
          onToggle={() => setOpen(!stageOpen)}
        />
      </AppHeader>
      <div className="flex justify-center pt-2 md:hidden">
        <ToggleGroup
          type="single"
          aria-label="Show"
          value={pane}
          onValueChange={(value) => {
            if (value === "chat" || value === "stage") setOpen(value === "stage");
          }}
        >
          <ToggleGroupItem value="chat" size="sm">
            <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.75} data-icon="inline-start" />
            Chat
          </ToggleGroupItem>
          <ToggleGroupItem value="stage" size="sm">
            <HugeiconsIcon icon={GlobeIcon} strokeWidth={1.75} data-icon="inline-start" />
            Preview
            {appError ? (
              <>
                <span aria-hidden className="size-1.5 rounded-full bg-current text-danger" />
                <span className="sr-only">, app error</span>
              </>
            ) : null}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className={cn("flex min-h-0 flex-1 flex-col", pane === "stage" && "max-md:hidden")}>
        <ThreadTranscript {...viewProps} onEditMessage={restoreDraft} onPreview={openPreview} />
        <WorkspaceComposer
          props={viewProps}
          restoredDraft={restoredDraft}
          latest={latest}
          placement={placement}
        />
      </div>
    </section>
  );
  // Mounted only while shown, so its reads never poll a hidden stage.
  const stage = stageOpen ? (
    <aside aria-label="Stage" className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <Workbench
        projectId={project.id}
        agent={project.agent}
        workspaceVersion={workbenchVersion(props.turns ?? [])}
        starting={props.sandboxStarting ?? false}
        appError={appError}
      />
    </aside>
  ) : null;
  // One tree whether or not the stage shows, so opening or closing it never remounts the chat
  // (its draft, attachments, dictation and open dialogs live there). The split registers the
  // stage panel when it mounts; only crossing the desktop breakpoint changes the root.
  if (desktop)
    return (
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel id="chat" minSize={360} className="flex h-full">
          {chat}
        </ResizablePanel>
        {stage ? (
          <>
            <ResizableHandle aria-label="Resize the preview" />
            <ResizablePanel id="stage" defaultSize="45%" minSize={360} className="flex h-full">
              {stage}
            </ResizablePanel>
          </>
        ) : null}
      </ResizablePanelGroup>
    );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {chat}
      {stage}
    </div>
  );
}

/** The inset panel: the new-app hero, or an app's chat column and stage. */
export function WorkspaceView(props: WorkspaceViewProps) {
  if (!props.project) return <NewAppView {...props} />;
  return <AppStudio {...props} project={props.project} />;
}
