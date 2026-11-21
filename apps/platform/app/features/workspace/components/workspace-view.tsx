import { BubbleChatIcon, GlobeIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

import type { ChatTurn, ComposerSubmission } from "../chat";
import { useOnline } from "../connection-state";
import type { ProjectStatus, ProjectView } from "../model";
import { useWorkspaceShell } from "../shell-context";
import { workbenchVersion } from "../workbench.queries";
import { AppHeader } from "./app-header";
import { Composer } from "./composer";
import { ConnectionGlyph } from "./connection-glyph";
import { RecentApps } from "./recent-apps";
import { TaskMenu } from "./task-menu";
import { TaskShip } from "./task-ship";
import { Transcript, TranscriptSkeleton, TranscriptStart, type Delivery } from "./transcript";
import { Workbench } from "./workbench";

function journalPhase(
  turn: ChatTurn | undefined,
  project: ProjectView | null,
): ProjectStatus | undefined {
  if (!turn) return project?.status;
  const status = turn.outcome?.status ?? "working";
  return status === "limited" ? (project?.status === "limited" ? "limited" : "ready") : status;
}

function shipAction(
  props: WorkspaceViewProps,
  latest: ChatTurn | undefined,
  phase: ProjectStatus | undefined,
) {
  const send = props.onSend;
  // Ship sends a message, so it waits for the same things a message does.
  const reason =
    phase === "limited"
      ? "Available when the provider limit resets"
      : latest && !latest.outcome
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
  delivery?: Delivery;
  queued?: string | null;
  queueError?: string;
  error?: string;
  connection?: "loading" | "connected" | "reconnecting" | "unavailable";
  onSend?: (input: ComposerSubmission, onSuccess: () => void) => void;
  onStop?: () => void;
  /** A stop or send is in flight (the thread page's mutation owns it). */
  stopping?: boolean;
  submitting?: boolean;
  onEdit?: (prompt: string, onSuccess: () => void) => void;
  onRemove?: () => void;
};

function ThreadTranscript({
  project,
  turns = [],
  loading,
  starting,
  delivery,
  error,
  queued,
  onSend,
  onEditMessage,
  onPreview,
}: WorkspaceViewProps & { onEditMessage: (prompt: string) => void; onPreview?: () => void }) {
  if (loading && !starting && !delivery) return <TranscriptSkeleton />;
  if (!turns.length && !delivery && !error && !starting) return <TranscriptStart />;
  return (
    <Transcript
      turns={turns}
      preview={project && onPreview ? { projectId: project.id, open: onPreview } : undefined}
      repository={project?.repository}
      repositorySha={project?.repositorySha}
      limit={journalPhase(turns.at(-1), project) === "limited" ? project?.limit : undefined}
      delivery={delivery}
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
  /** A message that was not sent, put back by Edit message. */
  restoredDraft: { text: string; key: number } | null;
  latest: ChatTurn | undefined;
}) {
  const { project, onLaunch } = props;
  return (
    <div ref={placement} className="shrink-0">
      <Composer
        key={restoredDraft?.key ?? 0}
        initialDraft={restoredDraft?.text ?? ""}
        agent={project?.agent}
        stopping={props.stopping}
        submitting={props.submitting}
        placeholder={project ? "Ask for a change." : "Describe the app you want."}
        busy={!!latest && !latest.outcome}
        currentModel={latest?.model ?? props.delivery?.model}
        currentEffort={latest?.effort ?? props.delivery?.effort}
        queued={props.queued}
        queueError={props.queueError}
        onDraftChange={props.onDraftChange}
        onSend={
          onLaunch
            ? (input) => onLaunch(input, placement.current?.getBoundingClientRect())
            : props.onSend &&
              ((input, clear) => {
                // The message leaves the composer at once; a failed send keeps it on its own
                // bubble with Retry, Edit message and Discard.
                props.onSend?.(input, () => {});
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

/** A draft put into the composer from outside it: Edit message or a starter prompt. */
function useRestoredDraft() {
  const [restoredDraft, setRestoredDraft] = useState<{ text: string; key: number } | null>(null);
  const restore = (text: string) =>
    setRestoredDraft((current) => ({ text, key: (current?.key ?? 0) + 1 }));
  return [restoredDraft, restore] as const;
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
function NewAppView(props: WorkspaceViewProps) {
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
    <section aria-label="New app" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <AppHeader />
      {props.delivery ? (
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
                Describe an app. Claude builds it in its own sandbox and you watch it in Preview.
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

/** The app page (DESIGN.md "Studio"): the chat column, then the always-visible stage. */
function AppStudio({ project, ...props }: WorkspaceViewProps & { project: ProjectView }) {
  const [pane, setPane] = useState<"chat" | "stage">("chat");
  const desktop = useSyncExternalStore(subscribeToDesktop, desktopSnapshot, serverDesktopSnapshot);
  const { setStageView } = useWorkspaceShell();
  const online = useOnline();
  const [restoredDraft, restoreDraft] = useRestoredDraft();
  const placement = useComposerPlacement(props.composerFrom);
  const latest = props.turns?.at(-1);
  const phase = journalPhase(latest, project);
  const viewProps = { ...props, project };
  const ship = shipAction(viewProps, latest, phase);
  function openPreview() {
    setPane("stage");
    setStageView(project.id, (view) => ({
      ...view,
      tab: "preview",
      previewRequest: view.previewRequest + 1,
    }));
  }
  const chat = (
    <section
      aria-label="Conversation"
      className={cn(
        "flex min-h-0 min-w-0 flex-col",
        desktop ? "h-full flex-1" : "md:w-105 md:max-w-1/2 md:min-w-80 md:flex-none md:border-r",
        pane === "chat" ? "max-md:flex-1" : "max-md:flex-none",
      )}
    >
      <AppHeader title={project.title} status={phase}>
        <ConnectionGlyph online={online} streamLost={props.connection === "reconnecting"} />
        <TaskMenu repository={project.repository} />
      </AppHeader>
      <div className="flex justify-center pt-2 md:hidden">
        <ToggleGroup
          type="single"
          aria-label="Show"
          value={pane}
          onValueChange={(value) => {
            if (value === "chat" || value === "stage") setPane(value);
          }}
        >
          <ToggleGroupItem value="chat" size="sm">
            <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.75} data-icon="inline-start" />
            Chat
          </ToggleGroupItem>
          <ToggleGroupItem value="stage" size="sm">
            <HugeiconsIcon icon={GlobeIcon} strokeWidth={1.75} data-icon="inline-start" />
            Preview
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
  const stage = (
    <aside
      aria-label="Stage"
      className={cn(
        "flex h-full min-h-0 min-w-0 flex-1 flex-col",
        pane === "chat" && "max-md:hidden",
      )}
    >
      {/* Phones mount the stage only while it is shown, so its reads do not poll unseen. */}
      {desktop || pane === "stage" ? (
        <Workbench
          projectId={project.id}
          workspaceVersion={workbenchVersion(props.turns ?? [])}
          starting={props.sandboxStarting ?? false}
          actions={
            <TaskShip
              projectId={project.id}
              repository={project.repository}
              onSend={ship.send}
              disabledReason={ship.reason}
            />
          }
        />
      ) : null}
    </aside>
  );
  if (desktop)
    return (
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel
          id="chat"
          defaultSize={420}
          minSize={320}
          maxSize="50%"
          groupResizeBehavior="preserve-pixel-size"
          className="flex h-full"
        >
          {chat}
        </ResizablePanel>
        <ResizableHandle aria-label="Resize the chat" />
        <ResizablePanel id="stage" minSize={320} className="flex h-full">
          {stage}
        </ResizablePanel>
      </ResizablePanelGroup>
    );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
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
