import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ComputerIcon,
  LinkSquare02Icon,
  Refresh01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { parsePatchFiles } from "@pierre/diffs";
import { CodeView, File, type CodeViewItem } from "@pierre/diffs/react";
import type { GitStatusEntry } from "@pierre/trees";
import { FileTree, useFileTree } from "@pierre/trees/react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useTheme } from "@/components/theme-context";
import { Button } from "@/components/ui/button";
import { diffViewOptions, sourceViewOptions } from "@/components/ui/code-view";
import { Empty, EmptyDescription, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { workspaceTreeAppearance } from "@/components/ui/file-tree";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusMark } from "@/components/ui/status-mark";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

import { workbenchQueries } from "../workbench.queries";

function PaneEmpty({
  title,
  children,
  failed,
  clean,
  retry,
  action,
}: {
  title: string;
  children: ReactNode;
  failed?: boolean;
  clean?: boolean;
  retry?: { refetch: () => void; isFetching: boolean };
  action?: { label: string; onClick: () => void; disabled?: boolean };
}) {
  return (
    <Empty size="sm">
      <EmptyMedia variant="icon">
        <StatusMark
          status={failed ? "failed" : clean ? "published" : "not-started"}
          size="lg"
          tone="faint"
          label={title}
        />
      </EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      <EmptyDescription>{children}</EmptyDescription>
      {retry || action ? (
        <Button
          size="sm"
          variant="outline"
          disabled={retry?.isFetching ?? action?.disabled}
          onClick={retry ? () => retry.refetch() : action?.onClick}
        >
          {retry ? "Retry" : action?.label}
        </Button>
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

function PreviewPane({ query }: { query: ReturnType<typeof usePreview> }) {
  const url = query.data?.url;
  if (!url) {
    if (query.isPending) return <PaneSkeleton />;
    if (query.isError)
      return (
        <PaneEmpty title="Preview unavailable" failed retry={query}>
          Could not connect to your app. Check its logs and confirm the server is listening on
          0.0.0.0:5173, then retry.
        </PaneEmpty>
      );
    return (
      <PaneEmpty title="Waiting for your app">
        Start a server on 0.0.0.0:5173. This panel connects when it is ready.
      </PaneEmpty>
    );
  }
  const address = new URL(url);
  return <LivePreview key={`${address.origin}${address.pathname}`} url={url} address={address} />;
}

function LivePreview({ url, address }: { url: string; address: URL }) {
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  // Polling renews the access signature, not the document already loaded in the iframe.
  const [frame, setFrame] = useState({ src: url, reloads: 0 });
  // The separate loopback hostname keeps the preview's scripts away from Doable's cookies.
  const sandbox =
    address.hostname === window.location.hostname
      ? "allow-scripts allow-forms allow-popups"
      : "allow-scripts allow-forms allow-popups allow-same-origin";
  return (
    <>
      <SubBar className="pl-2">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Reload the preview"
          onClick={() => setFrame(({ reloads }) => ({ src: url, reloads: reloads + 1 }))}
        >
          <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.75} />
        </Button>
        <span className="flex h-7 min-w-0 flex-1 items-center rounded-control bg-surface-sunken px-2.5 font-mono text-2xs text-foreground">
          <span className="truncate">{address.host}</span>
        </span>
        <span className="text-success">Live</span>
        <ToggleGroup
          type="single"
          className="max-md:hidden"
          value={device}
          onValueChange={(value) => {
            if (value === "desktop" || value === "phone") setDevice(value);
          }}
        >
          <ToggleGroupItem value="desktop" aria-label="Desktop width">
            <HugeiconsIcon icon={ComputerIcon} strokeWidth={1.75} />
          </ToggleGroupItem>
          <ToggleGroupItem value="phone" aria-label="Phone width">
            <HugeiconsIcon icon={SmartPhone01Icon} strokeWidth={1.75} />
          </ToggleGroupItem>
        </ToggleGroup>
        <Button asChild variant="ghost" size="icon-sm">
          <a href={url} target="_blank" rel="noreferrer" aria-label="Open the preview in a new tab">
            <HugeiconsIcon icon={LinkSquare02Icon} strokeWidth={1.75} />
          </a>
        </Button>
      </SubBar>
      <div className="flex min-h-0 flex-1 justify-center bg-surface-sunken p-4.5">
        <iframe
          key={frame.reloads}
          data-slot="preview-frame"
          title="Live app preview"
          src={frame.src}
          sandbox={sandbox}
          referrerPolicy="no-referrer"
          className={cn(
            "w-full self-stretch bg-white shadow-preview",
            device === "phone"
              ? "max-w-device-phone rounded-device"
              : "max-w-device-desktop rounded-preview",
          )}
        />
      </div>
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

function FilesPane({ projectId, changes }: { projectId: string; changes: GitStatusEntry[] }) {
  const { resolvedTheme } = useTheme();
  const [path, setPath] = useState("");
  const files = useQuery(workbenchQueries.files(projectId));
  const file = useQuery(workbenchQueries.file(projectId, path !== "", path));
  const paths = useMemo(
    () =>
      files.data?.entries.map((entry) =>
        entry.kind === "directory" ? `${entry.path}/` : entry.path,
      ) ?? [],
    [files.data],
  );
  if (files.isPending) return <PaneSkeleton />;
  if (files.isError)
    return (
      <PaneEmpty title="Files unavailable" failed retry={files}>
        The sandbox could not be read.
      </PaneEmpty>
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
          {file.isError ? (
            <PaneEmpty title="Could not read this file" failed retry={file}>
              It may have moved, or it may not be a small text file.
            </PaneEmpty>
          ) : null}
          {file.data && !file.isError ? (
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
  onShowFiles,
}: {
  query: ReturnType<typeof useChanges>;
  onShowFiles: () => void;
}) {
  const { resolvedTheme } = useTheme();
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const [layout, setLayout] = useState<"unified" | "split">("unified");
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
  if (query.isError)
    return (
      <PaneEmpty title="Changes unavailable" failed retry={query}>
        The sandbox could not compare its files with the last commit.
      </PaneEmpty>
    );
  if (!data) return <PaneSkeleton />;
  const head = data.head.slice(0, 7);
  if (!data.files.length)
    return (
      <PaneEmpty
        title="No uncommitted changes"
        clean
        action={{ label: "View files", onClick: onShowFiles }}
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
  if (terminal.isPending) return <PaneSkeleton />;
  if (terminal.isError)
    return (
      <PaneEmpty title="Terminal unavailable" failed retry={terminal}>
        The sandbox output could not be read.
      </PaneEmpty>
    );
  const { output, truncated } = terminal.data;
  if (!output)
    return (
      <PaneEmpty
        title={running ? "No terminal output yet" : "Nothing is running"}
        action={{
          label: "Refresh",
          onClick: () => terminal.refetch(),
          disabled: terminal.isFetching,
        }}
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
        {running ? (
          <span className="text-success">Running on port 5173</span>
        ) : (
          <span>Stopped</span>
        )}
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

function useChanges(projectId: string) {
  return useQuery(workbenchQueries.changes(projectId));
}

function usePreview(projectId: string, enabled: boolean) {
  return useQuery(workbenchQueries.preview(projectId, enabled));
}

export function Workbench({
  projectId,
  onBack,
  previewRequest,
}: {
  projectId: string;
  onBack?: () => void;
  previewRequest?: number;
}) {
  const [tab, setTab] = useState("preview");
  const [lastPreviewRequest, setLastPreviewRequest] = useState(previewRequest);
  const previewTrigger = useRef<HTMLButtonElement>(null);
  if (lastPreviewRequest !== previewRequest) {
    setLastPreviewRequest(previewRequest);
    if (previewRequest !== undefined) setTab("preview");
  }
  useEffect(() => {
    if (previewRequest !== undefined) previewTrigger.current?.focus();
  }, [previewRequest]);
  const preview = usePreview(projectId, tab === "preview" || tab === "terminal");
  const changes = useChanges(projectId);
  const changedFiles = changes.data?.files;
  const gitStatus = useMemo(
    () => changedFiles?.map((file) => ({ path: file.path, status: status[file.status] })) ?? [],
    [changedFiles],
  );
  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      aria-label="Workbench"
      className="h-full min-w-0 flex-1"
    >
      <div className="flex min-h-bar min-w-0 flex-none items-center gap-1 border-b px-2.5 py-1">
        {onBack ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Back to the conversation"
            className="md:hidden"
            onClick={onBack}
          >
            <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} />
          </Button>
        ) : null}
        <TabsList variant="workspace" aria-label="Workbench views">
          <TabsTrigger ref={previewTrigger} value="preview">
            Preview
          </TabsTrigger>
          <TabsTrigger value="files">Files</TabsTrigger>
          <TabsTrigger value="changes">
            Changes{changedFiles?.length ? <TabsCount>{changedFiles.length}</TabsCount> : null}
          </TabsTrigger>
          <TabsTrigger value="terminal">Terminal</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent forceMount value="preview">
        <PreviewPane key={projectId} query={preview} />
      </TabsContent>
      <TabsContent value="files">
        <FilesPane projectId={projectId} changes={gitStatus} />
      </TabsContent>
      <TabsContent value="changes">
        <ChangesPane query={changes} onShowFiles={() => setTab("files")} />
      </TabsContent>
      <TabsContent value="terminal">
        <TerminalPane projectId={projectId} running={!!preview.data?.url} />
      </TabsContent>
    </Tabs>
  );
}
