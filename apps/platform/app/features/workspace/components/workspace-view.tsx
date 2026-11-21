import {
  Add01Icon,
  Alert02Icon,
  Cancel01Icon,
  GithubIcon,
  LayoutRightIcon,
  Menu01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePanelRef } from "react-resizable-panels";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { cn } from "@/lib/utils";

import type { ChatTurn, ComposerSubmission } from "../chat";
import { threadStatus, type ProjectStatus, type ProjectView } from "../model";
import { useWorkspaceShell } from "../shell-context";
import { Composer } from "./composer";
import { NewTaskBackdrop } from "./new-task-backdrop";
import { TaskMenu } from "./task-menu";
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
  if (!send || (latest && !latest.outcome) || props.queued != null || phase === "limited") return;
  return (prompt: string) =>
    send({ prompt, model: latest?.model, effort: latest?.effort }, () => {});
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
  /** Null on the new-thread page. */
  project: ProjectView | null;
  turns?: ChatTurn[];
  /** The transcript and workbench are still loading. */
  loading: boolean;
  starting?: boolean;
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
  onEdit?: (prompt: string, onSuccess: () => void) => void;
  onRemove?: () => void;
};

function ThreadTabs({ project, phase }: { project: ProjectView | null; phase?: ProjectStatus }) {
  const { tabs, currentId, closeTab } = useWorkspaceShell();
  const visible =
    project && !tabs.some((tab) => tab.id === project.id)
      ? [...tabs, { ...project, updatedAt: "" }]
      : tabs;
  return (
    <nav aria-label="Open threads" className="flex min-w-0 flex-1 items-center gap-1">
      <div className="scroll-fade-x flex min-w-0 items-center gap-1 overflow-x-auto p-1">
        {visible.map((tab) => {
          const active = tab.id === currentId;
          const label = `${tab.title} — ${threadStatus[active && phase ? phase : tab.status].label}`;
          return (
            <div
              key={tab.id}
              className={cn(
                "group/tab flex h-8 max-w-48 shrink-0 items-center rounded-lg px-1 text-muted-foreground hover:bg-foreground/5 max-md:h-11",
                active && "bg-thumb text-foreground shadow-thumb hover:bg-thumb",
              )}
            >
              <Link
                to="/p/$projectId"
                params={{ projectId: tab.id }}
                aria-current={active ? "page" : undefined}
                aria-label={label}
                title={label}
                className="min-w-0 truncate rounded-md px-2 py-1 text-ui font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {tab.title}
              </Link>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={`Close ${tab.title}`}
                className={cn(
                  !active &&
                    "opacity-0 group-hover/tab:opacity-100 group-focus-within/tab:opacity-100 [@media(hover:none)]:opacity-100",
                )}
                onClick={() => closeTab(tab.id)}
              >
                <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
              </Button>
            </div>
          );
        })}
      </div>
      <Button asChild size="icon-sm" variant="ghost">
        <Link to="/" aria-label="New thread">
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} />
        </Link>
      </Button>
    </nav>
  );
}

function ThreadBar({
  project,
  phase,
  connection,
  dockOpen,
  onToggleDock,
  onShowDock,
  onShip,
}: {
  project: ProjectView | null;
  phase?: ProjectStatus;
  connection: WorkspaceViewProps["connection"];
  dockOpen: boolean;
  onToggleDock: () => void;
  onShowDock: () => void;
  onShip?: (prompt: string) => void;
}) {
  const { openThreads } = useWorkspaceShell();
  return (
    <header className="flex h-bar min-w-0 flex-none items-center gap-2 border-b pr-2 pl-2 md:pl-4.5">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Threads"
        className="md:hidden"
        onClick={openThreads}
      >
        <HugeiconsIcon icon={Menu01Icon} strokeWidth={1.75} />
      </Button>
      <ThreadTabs project={project} phase={phase} />
      {connection === "reconnecting" || connection === "unavailable" ? (
        <ConnectionNotice reconnecting={connection === "reconnecting"} />
      ) : null}
      {project?.repository ? (
        <Button asChild variant="ghost" size="xs" className="min-w-0 flex-[0_8_auto] max-md:hidden">
          <a href={`https://github.com/${project.repository}`} target="_blank" rel="noreferrer">
            <HugeiconsIcon icon={GithubIcon} strokeWidth={1.75} />
            <span className="truncate font-mono text-code">{project.repository.split("/")[1]}</span>
          </a>
        </Button>
      ) : null}
      {project ? (
        <Button variant="outline" size="xs" className="md:hidden" onClick={onShowDock}>
          Preview
        </Button>
      ) : null}
      {project ? <TaskMenu repository={project.repository} onShip={onShip} /> : null}
      <Button
        variant="ghost"
        size="icon"
        aria-label="Show or hide the workbench"
        aria-pressed={dockOpen}
        className={project ? "max-md:hidden" : "hidden"}
        onClick={onToggleDock}
      >
        <HugeiconsIcon icon={LayoutRightIcon} strokeWidth={1.75} />
      </Button>
    </header>
  );
}

function ConnectionNotice({ reconnecting }: { reconnecting: boolean }) {
  const label = reconnecting ? "Reconnecting" : "Conversation unavailable";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={label}>
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuGroup>
          <DropdownMenuItem disabled>
            {reconnecting
              ? "Reconnecting to the conversation."
              : "This conversation is unavailable."}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ThreadTranscript({
  project,
  turns = [],
  loading,
  starting,
  delivery,
  error,
  queued,
  onSend,
  onIdea,
  onPreview,
}: WorkspaceViewProps & { onIdea: (idea: string) => void; onPreview?: () => void }) {
  if (loading && !starting && !delivery) return <TranscriptSkeleton />;
  if (!turns.length && !delivery && !error && !starting) return <TranscriptStart onIdea={onIdea} />;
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
  ideaDraft,
  latest,
}: {
  props: WorkspaceViewProps;
  ideaDraft: string | null;
  latest: ChatTurn | undefined;
}) {
  const { project, onLaunch } = props;
  const placement = useComposerPlacement(props.composerFrom);
  return (
    <div ref={placement} className="shrink-0">
      <Composer
        key={ideaDraft ?? ""}
        initialDraft={ideaDraft ?? ""}
        placeholder={project ? "Message the agent." : "Describe the app you want."}
        busy={!!latest && !latest.outcome}
        currentModel={latest?.model ?? props.delivery?.model}
        currentEffort={latest?.effort ?? props.delivery?.effort}
        queued={props.queued}
        queueError={props.queueError}
        onDraftChange={props.onDraftChange}
        onSend={
          onLaunch
            ? (input) => onLaunch(input, placement.current?.getBoundingClientRect())
            : props.onSend
        }
        onStop={props.onStop}
        onEdit={props.onEdit}
        onRemove={props.onRemove}
      />
    </div>
  );
}

/** The inset panel: conversation on the left, workbench on the right. */
export function WorkspaceView(props: WorkspaceViewProps) {
  const { project } = props;
  const [pane, setPane] = useState<"chat" | "dock">("chat");
  const dock = useDock(project?.id);
  const [previewRequest, requestPreview] = useState<number>();
  function openPreview() {
    dock.expand();
    if (!dock.desktop) setPane("dock");
    requestPreview((request) => (request ?? 0) + 1);
  }
  const [ideaDraft, setIdeaDraft] = useState<string | null>(null);
  const latest = props.turns?.at(-1);
  const phase = journalPhase(latest, project);
  const composer = <WorkspaceComposer props={props} ideaDraft={ideaDraft} latest={latest} />;
  const conversation = (
    <section
      aria-label="Conversation"
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col", pane === "dock" && "max-md:hidden")}
    >
      <ThreadBar
        project={project}
        phase={phase}
        connection={props.connection}
        dockOpen={dock.open}
        onToggleDock={dock.toggle}
        onShowDock={() => setPane("dock")}
        onShip={shipAction(props, latest, phase)}
      />
      {!project && !props.loading ? (
        <NewTaskBackdrop
          opening={props.delivery && <ThreadTranscript {...props} onIdea={setIdeaDraft} />}
        >
          {composer}
        </NewTaskBackdrop>
      ) : (
        <>
          <ThreadTranscript {...props} onIdea={setIdeaDraft} onPreview={openPreview} />
          {composer}
        </>
      )}
    </section>
  );
  if (!project) return conversation;
  const workbench = (
    <aside
      aria-label="Workbench"
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col",
        pane === "chat" && "max-md:hidden",
        !dock.open && "md:hidden",
      )}
    >
      {dock.open || pane === "dock" ? (
        <Workbench
          key={project.id}
          projectId={project.id}
          previewRequest={previewRequest}
          onBack={() => setPane("chat")}
        />
      ) : null}
    </aside>
  );
  if (dock.desktop) {
    return (
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel id="conversation" defaultSize="44%" minSize="36%" className="flex h-full">
          {conversation}
        </ResizablePanel>
        <ResizableHandle aria-label="Resize workbench" className={cn(!dock.open && "hidden")} />
        <ResizablePanel
          id="workbench"
          panelRef={dock.panel}
          defaultSize={dock.open ? "56%" : "0%"}
          minSize="32%"
          collapsible
          className="flex h-full"
          onResize={(size) => dock.resize(size.asPercentage > 0)}
        >
          {workbench}
        </ResizablePanel>
      </ResizablePanelGroup>
    );
  }
  return (
    <>
      {conversation}
      {workbench}
    </>
  );
}

function useDock(id: string | undefined) {
  const { docks, setDock } = useWorkspaceShell();
  const open = id ? (docks[id] ?? false) : false;
  const panel = usePanelRef();
  const desktop = useSyncExternalStore(subscribeToDesktop, desktopSnapshot, serverDesktopSnapshot);
  return {
    open,
    panel,
    desktop,
    expand: () => panel.current?.expand(),
    toggle: () => {
      if (open) panel.current?.collapse();
      else panel.current?.expand();
    },
    resize: (next: boolean) => {
      if (id) setDock(id, next);
    },
  };
}
