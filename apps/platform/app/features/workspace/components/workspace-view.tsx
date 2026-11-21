import {
  GitBranchIcon,
  LayoutRightIcon,
  Menu01Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState, useSyncExternalStore, type ReactNode } from "react";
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
import { StatusMark } from "@/components/ui/status-mark";
import { cn } from "@/lib/utils";

import type { ProjectView, TurnView, WorkspacePhase } from "../model";
import { useOpenThreads } from "../shell-context";
import { Composer } from "./composer";
import { Transcript, TranscriptSkeleton, TranscriptStart, type Delivery } from "./transcript";
import { Workbench, type WorkbenchProps } from "./workbench";

const statusWord = {
  published: "Published",
  working: "Working",
  waking: "Waking",
  failed: "Failed",
} as const;

const markStatus = {
  published: "published",
  working: "working",
  waking: "working",
  failed: "failed",
} as const;

const desktopQuery = "(min-width: 48rem)";
function subscribeToDesktop(notify: () => void) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}
const desktopSnapshot = () => window.matchMedia(desktopQuery).matches;
const serverDesktopSnapshot = () => false;

export type WorkspaceViewProps = {
  /** Null on the new-thread page. */
  project: ProjectView | null;
  turns: TurnView[];
  phase: WorkspacePhase;
  /** The transcript and workbench are still loading. */
  loading: boolean;
  workbench: Omit<WorkbenchProps, "phase" | "loading" | "onBack">;
  delivery?: Delivery;
  onSend?: (prompt: string) => void;
  onStop?: () => void;
  onRetry?: (turn: TurnView) => void;
};

function ThreadBar({
  project,
  phase,
  dockOpen,
  onToggleDock,
  onShowDock,
}: {
  project: ProjectView | null;
  phase: WorkspacePhase;
  dockOpen: boolean;
  onToggleDock: () => void;
  onShowDock: () => void;
}) {
  const openThreads = useOpenThreads();
  const status = phase === "empty" ? null : phase;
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
      <h2 className="min-w-18 flex-[0_1_auto] truncate text-sm font-semibold">
        {project ? project.title : "New thread"}
      </h2>
      {status ? (
        <span className="inline-flex flex-none items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
          <StatusMark status={markStatus[status]} size="sm" tone="muted" />
          {statusWord[status]}
        </span>
      ) : null}
      <span className="flex-1" />
      {project?.repository ? (
        <Button
          asChild
          variant="ghost"
          size="chip"
          className="min-w-0 flex-[0_8_auto] max-md:hidden"
        >
          <a href={`https://github.com/${project.repository}`} target="_blank" rel="noreferrer">
            <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} />
            <span className="truncate font-mono text-code">{project.repository.split("/")[1]}</span>
          </a>
        </Button>
      ) : null}
      {project ? (
        <Button variant="outline" size="chip" className="md:hidden" onClick={onShowDock}>
          Preview
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Thread menu" className="max-md:hidden">
            <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            {project?.repository ? (
              <DropdownMenuItem asChild>
                <a
                  href={`https://github.com/${project.repository}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open the repository
                </a>
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem disabled>No repository yet</DropdownMenuItem>
            )}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Show or hide the workbench"
        aria-pressed={dockOpen}
        className="max-md:hidden"
        onClick={onToggleDock}
      >
        <HugeiconsIcon icon={LayoutRightIcon} strokeWidth={1.75} />
      </Button>
    </header>
  );
}

/**
 * The inset panel (DESIGN.md "Shell"): conversation on the left, the workbench on the right,
 * split by a hairline. On phones one of the two fills the panel.
 */
export function WorkspaceView(props: WorkspaceViewProps) {
  const { project, turns, phase, loading } = props;
  const [pane, setPane] = useState<"chat" | "dock">("chat");
  const [dockOpen, setDockOpen] = useState(true);
  const dockPanel = usePanelRef();
  const desktop = useSyncExternalStore(subscribeToDesktop, desktopSnapshot, serverDesktopSnapshot);
  const [ideaDraft, setIdeaDraft] = useState<string | null>(null);
  const busy = phase === "working" || phase === "waking";

  let body: ReactNode;
  if (loading) body = <TranscriptSkeleton />;
  else if (!turns.length && !props.delivery)
    body = <TranscriptStart onIdea={(idea) => setIdeaDraft(idea)} />;
  else
    body = (
      <Transcript
        turns={turns}
        phase={phase}
        repository={project?.repository}
        delivery={props.delivery}
        onRetry={props.onRetry}
        onShowLog={() => {
          props.workbench.onTab("logs");
          setDockOpen(true);
          setPane("dock");
        }}
      />
    );

  const conversation = (
    <section
      aria-label="Conversation"
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col", pane === "dock" && "max-md:hidden")}
    >
      <ThreadBar
        project={project}
        phase={phase}
        dockOpen={dockOpen}
        onToggleDock={() => {
          if (dockOpen) dockPanel.current?.collapse();
          else dockPanel.current?.expand();
        }}
        onShowDock={() => setPane("dock")}
      />
      {body}
      <Composer
        key={ideaDraft ?? ""}
        initialDraft={ideaDraft ?? ""}
        placeholder={project ? "Describe a change." : "Describe the app you want."}
        busy={busy}
        onSend={props.onSend}
        onStop={props.onStop}
      />
    </section>
  );
  const workbench = (
    <aside
      aria-label="Workbench"
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col",
        pane === "chat" && "max-md:hidden",
        !dockOpen && "md:hidden",
      )}
    >
      <Workbench
        {...props.workbench}
        phase={phase}
        loading={loading}
        onBack={() => setPane("chat")}
      />
    </aside>
  );
  if (desktop) {
    return (
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel id="conversation" defaultSize="44%" minSize="36%" className="flex h-full">
          {conversation}
        </ResizablePanel>
        <ResizableHandle aria-label="Resize workbench" className={cn(!dockOpen && "hidden")} />
        <ResizablePanel
          id="workbench"
          panelRef={dockPanel}
          defaultSize={dockOpen ? "56%" : "0%"}
          minSize="32%"
          collapsible
          className="flex h-full"
          onResize={(size) => setDockOpen(size.asPercentage > 0)}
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
