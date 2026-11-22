import {
  AlertCircleIcon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ComputerIcon,
  ComputerTerminal01Icon,
  GitCompareIcon,
  GlobeIcon,
  LinkSquare02Icon,
  MagicWand01Icon,
  Refresh01Icon,
  SmartPhone01Icon,
  SourceCodeIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { parsePatchFiles } from "@pierre/diffs";
import { CodeView, File, type CodeViewItem } from "@pierre/diffs/react";
import type { GitStatusEntry } from "@pierre/trees";
import { FileTree, useFileTree } from "@pierre/trees/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { useTheme } from "@/components/theme-context";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { diffViewOptions, sourceViewOptions } from "@/components/ui/code-view";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { workspaceTreeAppearance } from "@/components/ui/file-tree";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { StatusMark } from "@/components/ui/status-mark";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { initialStageView, stageTabs, useWorkspaceShell, type StageView } from "../shell-context";
import { workbenchKey, workbenchQueries } from "../workbench.queries";

function PaneEmpty({
  title,
  children,
  failed,
  clean,
  working,
  retry,
  action,
}: {
  title: string;
  children: ReactNode;
  failed?: boolean;
  clean?: boolean;
  working?: boolean;
  retry?: { refetch: () => void; isFetching: boolean };
  action?: { label: string; onClick: () => void; disabled?: boolean };
}) {
  return (
    <Empty size="sm">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <StatusMark
            status={failed ? "failed" : clean ? "published" : working ? "working" : "not-started"}
            size="lg"
            label={title}
          />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
      {retry || action ? (
        <EmptyContent>
          <Button
            size="sm"
            variant="outline"
            disabled={retry?.isFetching ?? action?.disabled}
            onClick={retry ? () => retry.refetch() : action?.onClick}
          >
            {retry ? "Retry" : action?.label}
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}

function PaneSkeleton() {
  return (
    <div className="flex flex-col gap-3 p-4.5" aria-busy="true" aria-label="Loading workspace">
      <Skeleton className="h-30" />
      <Skeleton className="h-3 w-[70%]" />
      <Skeleton className="h-3 w-[86%]" />
      <Skeleton className="h-3 w-[52%]" />
    </div>
  );
}

function SubBar({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "flex min-h-10 min-w-0 flex-none items-center gap-2 border-b py-1 pr-2 pl-3.5 text-xs text-muted-foreground",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** The current dev-server error and what "Fix it" can do about it now. */
export type AppError = {
  summary: string;
  /** Sends the error to the agent; absent while the app cannot take a message. */
  onFix?: () => void;
  /** Why Fix it cannot run now. */
  reason?: string;
  /** A message is being sent or a turn runs. */
  fixing: boolean;
};

/**
 * DESIGN.md "Stage": the app's dev-server error above the preview. Fix it sends the error and
 * the end of the terminal log as a normal message; Details opens the Terminal.
 */
export function AppErrorNotice({
  error,
  onDetails,
}: {
  error: AppError;
  /** Opens the Terminal; absent where there is none (a race lane). */
  onDetails?: () => void;
}) {
  const reasonId = useId();
  const reason =
    error.fixing || error.onFix ? undefined : (error.reason ?? "Unavailable right now");
  const fix = (
    <Button
      size="xs"
      disabled={error.fixing}
      aria-disabled={reason ? true : undefined}
      aria-describedby={reason ? reasonId : undefined}
      onClick={reason ? undefined : error.onFix}
    >
      {error.fixing ? (
        <Spinner data-icon="inline-start" aria-hidden />
      ) : (
        <HugeiconsIcon icon={MagicWand01Icon} strokeWidth={1.75} data-icon="inline-start" />
      )}
      {error.fixing ? "Fixing" : "Fix it"}
    </Button>
  );
  return (
    <SubBar className="gap-3">
      <Alert variant="destructive" className="flex-1">
        <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.75} aria-hidden />
        <AlertDescription>
          <span className="block font-medium text-foreground">The app hit an error</span>
          <span className="block truncate font-mono text-xs" title={error.summary}>
            {error.summary}
          </span>
        </AlertDescription>
      </Alert>
      {reason ? (
        <>
          <Tooltip>
            <TooltipTrigger asChild>{fix}</TooltipTrigger>
            <TooltipContent side="bottom">{reason}</TooltipContent>
          </Tooltip>
          <span id={reasonId} className="sr-only">
            {reason}
          </span>
        </>
      ) : (
        fix
      )}
      {onDetails ? (
        <Button variant="ghost" size="xs" onClick={onDetails}>
          Details
        </Button>
      ) : null}
    </SubBar>
  );
}

/** Every pane while the sandbox starts: nothing in it can be read yet. */
function StartingPane() {
  return (
    <PaneEmpty title="Starting workspace" working>
      Reserving a sandbox and loading the toolchain. The preview connects once the app runs.
    </PaneEmpty>
  );
}

function PreviewPane({
  query,
  device,
  reloads,
  agentName,
}: {
  query: ReturnType<typeof usePreview>;
  device: StageView["device"];
  reloads: number;
  agentName: string;
}) {
  const url = query.data?.url;
  if (!url) {
    // Decided by the data the stage already has: a refetch, a failed poll or a query that pauses
    // never swaps a shown state for a skeleton or an error.
    if (!query.data) {
      if (query.isError)
        return (
          <PaneEmpty
            title="Preview unavailable"
            failed
            retry={{ refetch: () => void query.refetch(), isFetching: false }}
          >
            The sandbox did not answer. Retry, or ask {agentName} to restart the app.
          </PaneEmpty>
        );
      if (query.isFetching) return <PaneSkeleton />;
    }
    return (
      <PaneEmpty title="No preview yet">
        Ask {agentName} to build or run the app. It opens here when it’s ready.
      </PaneEmpty>
    );
  }
  const address = new URL(url);
  return (
    <LivePreview
      key={`${address.origin}${address.pathname}`}
      url={url}
      address={address}
      device={device}
      reloads={reloads}
    />
  );
}

export function LivePreview({
  url,
  address,
  device,
  reloads,
}: {
  url: string;
  address: URL;
  device: StageView["device"];
  /** Moves when the owner reloads; the frame then loads the newest signed link. */
  reloads: number;
}) {
  // Polling renews the access signature, not the document already loaded in the iframe.
  const [frame, setFrame] = useState({ src: url, reloads });
  if (frame.reloads !== reloads) setFrame({ src: url, reloads });
  // The separate loopback hostname keeps the preview's scripts away from Doable's cookies.
  const sandbox =
    address.hostname === window.location.hostname
      ? "allow-scripts allow-forms allow-popups"
      : "allow-scripts allow-forms allow-popups allow-same-origin";
  return (
    <div className="flex min-h-0 flex-1 justify-center bg-surface-sunken p-4.5">
      <iframe
        key={frame.reloads}
        data-slot="preview-frame"
        title="Live app preview"
        src={frame.src}
        sandbox={sandbox}
        referrerPolicy="no-referrer"
        className={cn(
          // Leave the canvas to the app: a white backing hides default dark-scheme text.
          "w-full self-stretch shadow-preview",
          device === "phone"
            ? "max-w-device-phone rounded-device"
            : "max-w-device-desktop rounded-preview",
        )}
      />
    </div>
  );
}

/** The live preview's controls in the stage bar: host, Reload, device width, new tab. */
function PreviewControls({
  url,
  fetching,
  device,
  onDeviceChange,
  onReload,
}: {
  url: string;
  fetching: boolean;
  device: StageView["device"];
  onDeviceChange: (device: StageView["device"]) => void;
  onReload: () => void;
}) {
  const host = new URL(url).host;
  return (
    <>
      <span
        title={host}
        className="hidden h-7 max-w-64 min-w-0 items-center gap-1.5 rounded-md bg-surface-sunken px-2.5 font-mono text-xs text-muted-foreground shadow-inset @2xl:inline-flex"
      >
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current text-success" />
        <span className="sr-only">Live at </span>
        <span className="truncate">{host}</span>
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Reload the preview"
            disabled={fetching}
            onClick={onReload}
          >
            {fetching ? <Spinner /> : <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.75} />}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">Reload</TooltipContent>
      </Tooltip>
      <ToggleGroup
        type="single"
        className="hidden @2xl:flex max-md:hidden"
        aria-label="Preview width"
        value={device}
        onValueChange={(value) => {
          if (value === "desktop" || value === "phone") onDeviceChange(value);
        }}
      >
        <ToggleGroupItem value="desktop" aria-label="Desktop width">
          <HugeiconsIcon icon={ComputerIcon} strokeWidth={1.75} />
        </ToggleGroupItem>
        <ToggleGroupItem value="phone" aria-label="Phone width">
          <HugeiconsIcon icon={SmartPhone01Icon} strokeWidth={1.75} />
        </ToggleGroupItem>
      </ToggleGroup>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button asChild variant="ghost" size="icon-sm">
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              aria-label="Open the preview in a new tab"
            >
              <HugeiconsIcon icon={LinkSquare02Icon} strokeWidth={1.75} />
            </a>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">Open in a new tab</TooltipContent>
      </Tooltip>
    </>
  );
}

function SandboxTree({
  paths,
  changes,
  selected,
  onOpenFile,
}: {
  paths: string[];
  changes: GitStatusEntry[];
  selected: string;
  onOpenFile: (path: string) => void;
}) {
  const { model } = useFileTree({
    ...workspaceTreeAppearance,
    paths,
    initialExpansion: "open",
    initialSelectedPaths: selected ? [selected] : [],
    onSelectionChange: ([path]) => {
      if (path && model.getItem(path)?.isDirectory() === false) onOpenFile(path);
    },
  });
  const signature = paths.join("\n");
  const loadedSignature = useRef(signature);
  useEffect(() => {
    if (loadedSignature.current === signature) return;
    loadedSignature.current = signature;
    model.resetPaths(paths);
  }, [model, paths, signature]);
  useEffect(() => {
    if (selected) return;
    // Back to files closes the reader; clear the tree selection so the same row can reopen it.
    for (const path of model.getSelectedPaths()) model.getItem(path)?.deselect();
  }, [model, selected]);
  useEffect(() => model.setGitStatus(changes), [model, changes]);
  return <FileTree model={model} className="h-full" />;
}

const status = { A: "added", M: "modified", D: "deleted" } as const;

function FilesPane({
  projectId,
  changes,
  path,
  onPathChange: setPath,
}: {
  projectId: string;
  changes: GitStatusEntry[];
  path: string;
  onPathChange: (path: string) => void;
}) {
  const { resolvedTheme } = useTheme();
  const files = useQuery(workbenchQueries.files(projectId));
  const file = useQuery(workbenchQueries.file(projectId, path !== "", path));
  const paths = useMemo(
    () =>
      files.data?.entries.map((entry) =>
        entry.kind === "directory" ? `${entry.path}/` : entry.path,
      ) ?? [],
    [files.data],
  );
  // A failed refetch keeps the tree it already shows.
  if (!files.data)
    return files.isError ? (
      <PaneEmpty title="Files unavailable" failed retry={files}>
        The sandbox could not be read.
      </PaneEmpty>
    ) : (
      <PaneSkeleton />
    );
  if (!paths.length)
    return (
      <PaneEmpty
        title="No files yet"
        action={{ label: "Refresh", onClick: () => files.refetch(), disabled: files.isFetching }}
      >
        Files appear when the agent creates them.
      </PaneEmpty>
    );
  return (
    <>
      <SubBar>
        {path ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="md:hidden"
            aria-label="Back to files"
            onClick={() => setPath("")}
          >
            <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} />
          </Button>
        ) : null}
        <span className="flex-1 truncate font-mono text-code text-foreground">
          {path ? path.split("/").join(" / ") : "Choose a file"}
        </span>
        <span className="max-md:hidden">The sandbox as it is now</span>
      </SubBar>
      {files.data.truncated ? <SubBar>Some files aren’t shown.</SubBar> : null}
      <div className="flex min-h-0 flex-1">
        <div
          className={cn(
            "min-w-0 flex-1 overflow-auto p-2 md:w-tree md:flex-none md:border-r",
            path && "max-md:hidden",
          )}
        >
          <SandboxTree paths={paths} changes={changes} selected={path} onOpenFile={setPath} />
        </div>
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 overflow-auto",
            path ? "flex flex-col" : "hidden md:flex",
          )}
        >
          {!path ? <PaneEmpty title="No file open">Choose a file in the tree.</PaneEmpty> : null}
          {path && file.isPending ? <PaneSkeleton /> : null}
          {file.isError && !file.data ? (
            <PaneEmpty title="Could not read this file" failed retry={file}>
              It may have moved, or it may not be a small text file.
            </PaneEmpty>
          ) : null}
          {file.data ? (
            <File
              key={file.data.path}
              file={{ name: file.data.path, contents: file.data.content }}
              options={{ ...sourceViewOptions, theme: sourceViewOptions.theme[resolvedTheme] }}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}

function ChangesPane({
  query,
  layout,
  onLayoutChange: setLayout,
  onShowFiles,
}: {
  query: ReturnType<typeof useChanges>;
  layout: StageView["layout"];
  onLayoutChange: (layout: StageView["layout"]) => void;
  onShowFiles: () => void;
}) {
  const { resolvedTheme } = useTheme();
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const data = query.data;
  const patches = useMemo(
    () =>
      new Map(
        data?.files.flatMap((file) => {
          if (!file.patch) return [];
          try {
            const diff = parsePatchFiles(file.patch, { throwOnError: true })[0]?.files[0];
            return diff?.hunks.length ? [[file.path, diff] as const] : [];
          } catch {
            return [];
          }
        }),
      ),
    [data],
  );
  if (!data)
    return query.isError ? (
      <PaneEmpty title="Changes unavailable" failed retry={query}>
        The sandbox could not compare its files with the last commit.
      </PaneEmpty>
    ) : (
      <PaneSkeleton />
    );
  const head = data.head.slice(0, 7);
  if (!data.files.length)
    return (
      <PaneEmpty
        title="No uncommitted changes"
        clean
        action={{ label: "View code", onClick: onShowFiles }}
      >
        Everything is in commit {head}.
      </PaneEmpty>
    );
  const filesById = new Map(data.files.map((file) => [file.path, file]));
  const items: CodeViewItem<undefined>[] = data.files.map((file, index) => {
    const collapsed = (index !== 0) !== toggled.has(file.path);
    const common = {
      id: file.path,
      collapsed,
      version: query.dataUpdatedAt * 2 + Number(collapsed),
    };
    const diff = patches.get(file.path);
    return diff
      ? { ...common, type: "diff", fileDiff: diff }
      : {
          ...common,
          type: "file",
          file: {
            name: file.path,
            contents: "No text diff is available for this file.",
            lang: "text",
          },
        };
  });
  return (
    <>
      <SubBar className="flex-wrap">
        <span className="flex-1">
          Uncommitted, compared with <span className="font-mono">{head}</span>
        </span>
        <span className="whitespace-nowrap">
          <span className="text-success">
            +{data.files.reduce((sum, file) => sum + (file.additions ?? 0), 0)}
          </span>{" "}
          <span className="text-destructive">
            −{data.files.reduce((sum, file) => sum + (file.deletions ?? 0), 0)}
          </span>{" "}
          in {data.files.length} {data.files.length === 1 ? "file" : "files"}
        </span>
        <ToggleGroup
          type="single"
          value={layout}
          aria-label="Diff layout"
          onValueChange={(value) => {
            if (value === "unified" || value === "split") setLayout(value);
          }}
        >
          <ToggleGroupItem size="xs" value="unified">
            Unified
          </ToggleGroupItem>
          <ToggleGroupItem size="xs" value="split">
            Split
          </ToggleGroupItem>
        </ToggleGroup>
      </SubBar>
      {data.truncated ? <SubBar>Some changes are too large to show.</SubBar> : null}
      <CodeView
        className="min-h-0 flex-1 overflow-auto"
        items={items}
        options={{
          ...diffViewOptions,
          theme: diffViewOptions.theme[resolvedTheme],
          diffStyle: layout,
          unsafeCSS: `
            @media (pointer: coarse) {
              [data-gutter], [data-interactive-line-numbers] [data-column-number] {
                touch-action: pan-y pinch-zoom;
              }
            }
            [data-hovered] { --diffs-computed-hovered-line-bg: var(--diffs-computed-editor-active-line-bg); }
            [data-column-number][data-hovered] { color: var(--diffs-fg); }
          `,
        }}
        renderCustomHeader={(item) => {
          const file = filesById.get(item.id);
          if (!file) return null;
          return (
            <button
              type="button"
              aria-expanded={!item.collapsed}
              className="flex h-8.5 w-full cursor-pointer items-center gap-2 border-y bg-surface-sunken px-3 font-mono text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={() => {
                setToggled((current) => {
                  const next = new Set(current);
                  if (!next.delete(file.path)) next.add(file.path);
                  return next;
                });
              }}
            >
              <HugeiconsIcon
                icon={ArrowDown01Icon}
                strokeWidth={1.75}
                aria-hidden
                className={cn("size-3 text-faint", item.collapsed && "-rotate-90")}
              />
              <span className="min-w-0 flex-1 truncate text-left">{file.path}</span>
              {file.additions ? <span className="text-success">+{file.additions}</span> : null}
              {file.deletions ? <span className="text-destructive">−{file.deletions}</span> : null}
            </button>
          );
        }}
      />
    </>
  );
}

function TerminalPane({ projectId, running }: { projectId: string; running: boolean }) {
  const terminal = useQuery(workbenchQueries.terminal(projectId));
  if (!terminal.data)
    return terminal.isError ? (
      <PaneEmpty
        title="Terminal unavailable"
        failed
        retry={{ refetch: () => void terminal.refetch(), isFetching: false }}
      >
        The sandbox output could not be read.
      </PaneEmpty>
    ) : (
      <PaneSkeleton />
    );
  const { output, truncated } = terminal.data;
  if (!output)
    return (
      <PaneEmpty
        title={running ? "No terminal output yet" : "Nothing is running"}
        // The tail polls, so Refresh stays enabled instead of blinking with each read.
        action={{ label: "Refresh", onClick: () => void terminal.refetch() }}
      >
        {running
          ? "Output appears here when the dev server writes to its log."
          : "Commands the agent leaves running, such as the dev server, show their output here."}
      </PaneEmpty>
    );
  return (
    <>
      <SubBar>
        <span className="font-mono">Dev server</span>
        {running ? <span className="text-success">Running</span> : <span>Stopped</span>}
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="xs"
          disabled={!output}
          onClick={() => void navigator.clipboard.writeText(output)}
        >
          Copy
        </Button>
      </SubBar>
      {truncated ? <SubBar>Showing the latest 64 KB.</SubBar> : null}
      <pre className="min-h-0 flex-1 overflow-auto bg-surface-sunken px-4 py-2.5 font-mono text-xs leading-code whitespace-pre-wrap">
        {output || "No terminal output yet."}
      </pre>
    </>
  );
}

function useChanges(projectId: string, enabled: boolean) {
  return useQuery(workbenchQueries.changes(projectId, enabled));
}

function usePreview(projectId: string, enabled: boolean) {
  return useQuery(workbenchQueries.preview(projectId, enabled));
}

const tabViews = {
  preview: { label: "Preview", icon: GlobeIcon },
  files: { label: "Code", icon: SourceCodeIcon },
  changes: { label: "Changes", icon: GitCompareIcon },
  terminal: { label: "Terminal", icon: ComputerTerminal01Icon },
} as const;

function isStageTab(value: string): value is StageView["tab"] {
  return stageTabs.some((tab) => tab === value);
}

const paneClass = "flex min-h-0 flex-1 flex-col overflow-auto data-[state=inactive]:hidden";

/**
 * The stage beside the chat (DESIGN.md "Stage"): a 52px bar with the view tabs, the live
 * preview's controls, then the open view. It is mounted only
 * while open, so its reads poll only then; a starting sandbox shows why each view is empty.
 */
export function Workbench({
  projectId,
  agent,
  workspaceVersion,
  starting,
  appError,
}: {
  projectId: string;
  agent: "claude" | "codex";
  /** Moves when a transcript step may have changed the sandbox (`workbenchVersion`). */
  workspaceVersion: string;
  /** The sandbox is starting, so none of its views can be read yet. */
  starting: boolean;
  /** A dev-server error the owner has not had fixed yet. */
  appError?: AppError;
}) {
  const { stageViews, setStageView } = useWorkspaceShell();
  const view = stageViews[projectId] ?? initialStageView;
  const updateView = (patch: Partial<StageView>) =>
    setStageView(projectId, (current) => ({ ...current, ...patch }));
  const previewTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // The request count outlives this stage, so a remount does not steal focus again.
    if (view.previewRequest === view.focusedRequest) return;
    previewTrigger.current?.focus();
    setStageView(projectId, (current) => ({ ...current, focusedRequest: current.previewRequest }));
  }, [projectId, setStageView, view.previewRequest, view.focusedRequest]);
  const client = useQueryClient();
  const seenVersion = useRef(workspaceVersion);
  useEffect(() => {
    // Mounting reads fresh data; later transcript steps invalidate instead of polling.
    if (seenVersion.current === workspaceVersion) return;
    seenVersion.current = workspaceVersion;
    void client.invalidateQueries({ queryKey: workbenchKey(projectId) });
  }, [client, projectId, workspaceVersion]);
  const [reloads, setReloads] = useState(0);
  const tab = view.tab;
  const preview = usePreview(projectId, !starting && (tab === "preview" || tab === "terminal"));
  const changes = useChanges(projectId, !starting);
  const changedFiles = changes.data?.files;
  const gitStatus = useMemo(
    () => changedFiles?.map((file) => ({ path: file.path, status: status[file.status] })) ?? [],
    [changedFiles],
  );
  const url = preview.data?.url;
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => {
        if (isStageTab(value)) updateView({ tab: value });
      }}
      aria-label="Stage"
      className="h-full min-h-0 min-w-0 flex-1 gap-0"
    >
      <div className="@container flex h-(--header-height) min-w-0 flex-none items-center gap-1.5 border-b px-2.5">
        <TabsList
          variant="workspace"
          sizing="content"
          aria-label="Stage views"
          className="shrink-0 justify-start"
        >
          {stageTabs.map((value) => {
            const { label, icon } = tabViews[value];
            const count = value === "changes" ? (changedFiles?.length ?? 0) : 0;
            const failed = value === "terminal" && !!appError;
            const name = count
              ? `${label}, ${count} changed ${count === 1 ? "file" : "files"}`
              : failed
                ? `${label}, app error`
                : label;
            return (
              <Tooltip key={value}>
                <TooltipTrigger asChild>
                  <TabsTrigger
                    ref={value === "preview" ? previewTrigger : undefined}
                    value={value}
                    aria-label={name}
                    className="shrink-0"
                  >
                    <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden="true" />
                    <span className="hidden @xl:inline">{label}</span>
                    {count > 0 ? (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {count > 99 ? "99+" : count}
                      </span>
                    ) : null}
                    {failed ? (
                      <span aria-hidden className="size-1.5 rounded-full bg-current text-danger" />
                    ) : null}
                  </TabsTrigger>
                </TooltipTrigger>
                <TooltipContent side="bottom" className="@xl:hidden">
                  {name}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </TabsList>
        <span className="min-w-0 flex-1" />
        {tab === "preview" && url && !starting ? (
          <PreviewControls
            url={url}
            fetching={preview.isFetching}
            device={view.device}
            onDeviceChange={(device) => updateView({ device })}
            onReload={() => {
              setReloads((count) => count + 1);
              void preview.refetch();
            }}
          />
        ) : null}
      </div>
      <TabsContent forceMount value="preview" className={paneClass}>
        {starting ? (
          <StartingPane />
        ) : (
          <>
            {appError ? (
              <AppErrorNotice error={appError} onDetails={() => updateView({ tab: "terminal" })} />
            ) : null}
            <PreviewPane
              key={projectId}
              query={preview}
              device={view.device}
              reloads={reloads}
              agentName={agent === "codex" ? "Codex" : "Claude"}
            />
          </>
        )}
      </TabsContent>
      <TabsContent value="files" className={paneClass}>
        {starting ? (
          <StartingPane />
        ) : (
          <FilesPane
            projectId={projectId}
            changes={gitStatus}
            path={view.path}
            onPathChange={(path) => updateView({ path })}
          />
        )}
      </TabsContent>
      <TabsContent value="changes" className={paneClass}>
        {starting ? (
          <StartingPane />
        ) : (
          <ChangesPane
            query={changes}
            layout={view.layout}
            onLayoutChange={(layout) => updateView({ layout })}
            onShowFiles={() => updateView({ tab: "files" })}
          />
        )}
      </TabsContent>
      <TabsContent value="terminal" className={paneClass}>
        {starting ? <StartingPane /> : <TerminalPane projectId={projectId} running={!!url} />}
      </TabsContent>
    </Tabs>
  );
}
