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
import { CodeView, type CodeViewItem } from "@pierre/diffs/react";
import type { GitStatusEntry } from "@pierre/trees";
import { FileTree, useFileTree } from "@pierre/trees/react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { diffViewOptions, sourceViewOptions } from "@/components/ui/code-view";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { workspaceTreeAppearance } from "@/components/ui/file-tree";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusMark } from "@/components/ui/status-mark";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

import type {
  BuildLog,
  ProjectStatus,
  Revision,
  RevisionChanges,
  SandboxFiles,
  WorkbenchData,
  WorkbenchTab,
  WorkspacePhase,
} from "../model";

/** Everything the workbench shows. `undefined` data is loading; `unavailable` names the reason. */
export type WorkbenchProps = {
  phase: WorkspacePhase;
  loading: boolean;
  tab: WorkbenchTab;
  onTab: (tab: WorkbenchTab) => void;
  /** Newest first. */
  revisions: Revision[];
  /** The revision the preview shows; defaults to the newest. */
  revision?: number;
  onRevision: (revision: number) => void;
  /** The revision a running or failed turn is producing. */
  pendingRevision?: number;
  files?: WorkbenchData<SandboxFiles>;
  onOpenFile: (path: string) => void;
  changes?: WorkbenchData<RevisionChanges>;
  log?: WorkbenchData<BuildLog>;
  /** Phones: back to the conversation. */
  onBack: () => void;
  /** Renders the preview frame; the fixture harness draws a static app instead of an iframe. */
  renderPreview?: (revision: Revision, device: "desktop" | "phone") => ReactNode;
};

function PaneEmpty({
  status,
  title,
  children,
}: {
  status: ProjectStatus;
  title: string;
  children: ReactNode;
}) {
  return (
    <Empty>
      <EmptyMedia>
        <StatusMark status={status} size="lg" tone="faint" label={title} />
      </EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      <EmptyDescription>{children}</EmptyDescription>
    </Empty>
  );
}

function PaneSkeleton() {
  return (
    <div className="p-4.5" aria-busy>
      <Skeleton className="h-30" />
      <Skeleton className="mt-3 h-3 w-[70%]" />
      <Skeleton className="mt-3 h-3 w-[86%]" />
      <Skeleton className="mt-3 h-3 w-[52%]" />
    </div>
  );
}

function SubBar({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex min-h-10 min-w-0 flex-none items-center gap-2 border-b py-1 pr-2 pl-3.5 text-xs text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

const unavailable = (
  <PaneEmpty status="not-started" title="Not available yet">
    The sandbox does not serve this yet. The preview shows every published revision.
  </PaneEmpty>
);

function previewNotice(phase: WorkspacePhase, shown: number, pending: number) {
  if (phase === "waking") return `Showing revision ${shown} while the sandbox wakes.`;
  if (phase === "working") return `Showing revision ${shown} while revision ${pending} builds.`;
  if (phase === "failed") return `Showing revision ${shown}. Revision ${pending} did not build.`;
  return null;
}

function PreviewEmpty({ phase }: { phase: WorkspacePhase }) {
  if (phase === "working" || phase === "waking")
    return (
      <PaneEmpty status="working" title="Building the first revision">
        Your app appears here when the build finishes.
      </PaneEmpty>
    );
  if (phase === "failed")
    return (
      <PaneEmpty status="failed" title="Nothing published yet">
        The first build failed. Its error is in the conversation.
      </PaneEmpty>
    );
  return (
    <PaneEmpty status="not-started" title="Nothing to preview yet">
      Your app appears here after the first build.
    </PaneEmpty>
  );
}

function PreviewPane({
  phase,
  loading,
  shown,
  pendingRevision,
  renderPreview,
}: {
  phase: WorkspacePhase;
  loading: boolean;
  shown?: Revision;
  pendingRevision?: number;
  renderPreview: NonNullable<WorkbenchProps["renderPreview"]>;
}) {
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  // Reload remounts the frame; the preview origin is not ours to script.
  const [reloads, setReloads] = useState(0);
  if (!loading && !shown) return <PreviewEmpty phase={phase} />;
  const notice =
    shown && pendingRevision ? previewNotice(phase, shown.number, pendingRevision) : null;
  return (
    <>
      <SubBar className="pl-2">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Reload the preview"
          disabled={!shown}
          onClick={() => setReloads(reloads + 1)}
        >
          <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.75} />
        </Button>
        <span className="flex h-7 min-w-0 flex-1 items-center truncate rounded-control bg-surface-sunken px-2.5 font-mono text-2xs text-foreground">
          {shown?.previewUrl.replace(/^https:\/\//u, "")}
        </span>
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
        {shown ? (
          <Button asChild variant="ghost" size="icon-sm">
            <a
              href={shown.previewUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="Open the preview in a new tab"
            >
              <HugeiconsIcon icon={LinkSquare02Icon} strokeWidth={1.75} />
            </a>
          </Button>
        ) : null}
      </SubBar>
      {notice ? (
        <div className="flex flex-none items-center gap-2 border-b px-3.5 py-2 text-xs text-muted-foreground">
          <StatusMark status={phase === "failed" ? "failed" : "working"} size="sm" tone="muted" />
          {notice}
        </div>
      ) : null}
      {loading || !shown ? (
        <PaneSkeleton />
      ) : (
        <div key={reloads} className="flex flex-1 justify-center bg-surface-sunken p-4.5">
          {renderPreview(shown, device)}
        </div>
      )}
    </>
  );
}

function treeStatus(files: SandboxFiles): GitStatusEntry[] {
  const status = { A: "added", M: "modified", D: "deleted" } as const;
  return files.tree.flatMap((entry) =>
    entry.change ? [{ path: entry.path, status: status[entry.change] }] : [],
  );
}

function SandboxTree({
  files,
  onOpenFile,
}: {
  files: SandboxFiles;
  onOpenFile: (path: string) => void;
}) {
  const paths = files.tree.map((entry) => (entry.kind === "dir" ? `${entry.path}/` : entry.path));
  const { model } = useFileTree({
    ...workspaceTreeAppearance,
    paths,
    initialExpansion: "open",
    search: false,
    gitStatus: treeStatus(files),
    initialSelectedPaths: files.file ? [files.file.path] : [],
    onSelectionChange: (selected) => {
      const path = selected[0];
      if (path && !path.endsWith("/")) onOpenFile(path);
    },
  });
  return <FileTree model={model} className="h-full" />;
}

function FilesPane({
  phase,
  loading,
  files,
  onOpenFile,
}: {
  phase: WorkspacePhase;
  loading: boolean;
  files?: WorkbenchData<SandboxFiles>;
  onOpenFile: (path: string) => void;
}) {
  if (phase === "empty")
    return (
      <PaneEmpty status="not-started" title="No files yet">
        The first build starts from a React and Tailwind template.
      </PaneEmpty>
    );
  if (phase === "waking")
    return (
      <PaneEmpty status="working" title="The sandbox is waking">
        Files load in about ten seconds.
      </PaneEmpty>
    );
  if (loading || !files) return <PaneSkeleton />;
  if (files.state === "unavailable") return unavailable;
  const { file } = files.data;
  const source: CodeViewItem<undefined>[] = file
    ? [
        {
          id: file.path,
          type: "file",
          version: 0,
          file: { name: file.path, contents: file.text, lang: "text" },
        },
      ]
    : [];
  return (
    <>
      <SubBar>
        <span className="truncate font-mono text-code text-foreground">
          {file ? file.path.split("/").join(" / ") : "Choose a file"}
        </span>
        <span className="flex-1" />
        <span className="max-md:hidden">The sandbox as it is now</span>
        {file?.githubUrl ? (
          <Button asChild variant="ghost" size="icon-sm">
            <a
              href={file.githubUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="Open this file on GitHub"
            >
              <HugeiconsIcon icon={LinkSquare02Icon} strokeWidth={1.75} />
            </a>
          </Button>
        ) : null}
      </SubBar>
      <div className="flex min-h-0 flex-1">
        <div className="w-tree flex-none overflow-auto border-r p-2 max-md:hidden">
          <SandboxTree files={files.data} onOpenFile={onOpenFile} />
        </div>
        {file ? (
          <CodeView
            items={source}
            options={sourceViewOptions}
            className="min-h-0 min-w-0 flex-1 overflow-auto"
          />
        ) : (
          <PaneEmpty status="not-started" title="No file open">
            Choose a file in the tree.
          </PaneEmpty>
        )}
      </div>
    </>
  );
}

function ChangesPane({
  phase,
  loading,
  changes,
  pendingRevision,
}: {
  phase: WorkspacePhase;
  loading: boolean;
  changes?: WorkbenchData<RevisionChanges>;
  pendingRevision?: number;
}) {
  // The first file opens by default; a click flips a file from its default.
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const [layout, setLayout] = useState<"unified" | "split">("unified");
  if (phase === "empty")
    return (
      <PaneEmpty status="not-started" title="No changes yet">
        Each build lists the files it touched here.
      </PaneEmpty>
    );
  if (phase === "working" || phase === "waking")
    return (
      <PaneEmpty status="working" title={`Revision ${pendingRevision ?? "next"} is in progress`}>
        Its changes appear here when the build finishes.
      </PaneEmpty>
    );
  if (loading || !changes) return <PaneSkeleton />;
  if (changes.state === "unavailable") return unavailable;
  const data = changes.data;
  const added = data.files.reduce((sum, file) => sum + file.added, 0);
  const removed = data.files.reduce((sum, file) => sum + file.removed, 0);
  const filesById = new Map(data.files.map((file) => [file.path, file]));
  const items: CodeViewItem<undefined>[] = data.files.map((file, index) => {
    const collapsed = (index !== 0) !== toggled.has(file.path);
    const common = { id: file.path, collapsed, version: Number(collapsed) };
    try {
      const parsed = parsePatchFiles(file.patch, {
        cacheKeyPrefix: `${data.revision}:${file.path}`,
        throwOnError: true,
      })[0]?.files[0];
      if (parsed?.hunks.length) return { ...common, type: "diff", fileDiff: parsed };
    } catch {
      // Keep the file visible when Git could not provide a complete textual patch.
    }
    return {
      ...common,
      type: "file",
      file: { name: file.path, contents: "Patch unavailable for this file.", lang: "text" },
    };
  });
  return (
    <>
      <SubBar>
        <span className="truncate">
          {data.published
            ? data.base
              ? `Revision ${data.revision} compared with revision ${data.base}`
              : `Revision ${data.revision}`
            : "From the failed build. Not published."}
        </span>
        <span className="flex-1" />
        <span className="whitespace-nowrap">
          <span className="text-success">+{added}</span>{" "}
          <span className="text-destructive">−{removed}</span> in {data.files.length}{" "}
          {data.files.length === 1 ? "file" : "files"}
        </span>
        <ToggleGroup
          type="single"
          value={layout}
          aria-label="Diff layout"
          onValueChange={(value) => {
            if (value === "unified" || value === "split") setLayout(value);
          }}
        >
          <ToggleGroupItem size="text" value="unified">
            Unified
          </ToggleGroupItem>
          <ToggleGroupItem size="text" value="split">
            Split
          </ToggleGroupItem>
        </ToggleGroup>
      </SubBar>
      <CodeView
        key={data.revision}
        className="min-h-0 flex-1 overflow-auto"
        items={items}
        options={{ ...diffViewOptions, diffStyle: layout }}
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
              {file.added ? <span className="text-success">+{file.added}</span> : null}
              {file.removed ? <span className="text-destructive">−{file.removed}</span> : null}
            </button>
          );
        }}
      />
    </>
  );
}

/** Log lines never reorder; a line's number is its identity. */
function numberedLines(lines: BuildLog["lines"]) {
  return lines.map((line, at) => ({ ...line, number: at + 1 }));
}

function LogsPane({
  phase,
  loading,
  log,
  pendingRevision,
}: {
  phase: WorkspacePhase;
  loading: boolean;
  log?: WorkbenchData<BuildLog>;
  pendingRevision?: number;
}) {
  if (phase === "empty")
    return (
      <PaneEmpty status="not-started" title="No builds yet">
        Install and build output appears here.
      </PaneEmpty>
    );
  if (phase === "working" || phase === "waking")
    return (
      <PaneEmpty status="working" title={`Revision ${pendingRevision ?? "next"} has not built yet`}>
        The build starts when the agent finishes editing.
      </PaneEmpty>
    );
  if (loading || !log) return <PaneSkeleton />;
  if (log.state === "unavailable") return unavailable;
  const data = log.data;
  const text = data.lines.map((line) => line.text).join("\n");
  return (
    <>
      <SubBar>
        <span>
          {data.ok
            ? `Build of revision ${data.revision}`
            : `Build of revision ${data.revision}, failed`}
        </span>
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="chip"
          onClick={() => void navigator.clipboard.writeText(text)}
        >
          Copy
        </Button>
      </SubBar>
      <pre className="min-h-0 flex-1 overflow-auto bg-surface-sunken px-1 py-2.5 font-mono text-xs leading-code">
        {numberedLines(data.lines).map((line) => (
          <div
            key={line.number}
            className={cn(
              "min-h-[1lh] pl-13 whitespace-pre-wrap",
              line.tone === "error" && "text-destructive",
              line.tone === "success" && "text-success",
            )}
          >
            {line.text}
          </div>
        ))}
      </pre>
    </>
  );
}

function defaultRenderPreview(revision: Revision, device: "desktop" | "phone") {
  return (
    <iframe
      data-slot="preview-frame"
      title={`Preview of revision ${revision.number}`}
      src={revision.previewUrl}
      sandbox="allow-scripts allow-forms allow-popups"
      className={cn(
        "h-full w-full self-stretch rounded-preview bg-white shadow-preview",
        device === "phone" ? "max-w-device-phone rounded-device" : "max-w-device-desktop",
      )}
    />
  );
}

/** Preview, Files, Changes and Logs with the revision picker (DESIGN.md "Workbench"). */
export function Workbench(props: WorkbenchProps) {
  const { phase, loading, tab, onTab, revisions, onBack } = props;
  const shown = revisions.find((revision) => revision.number === props.revision) ?? revisions[0];
  const changeCount =
    !loading && props.changes?.state === "ready" && (phase === "published" || phase === "failed")
      ? props.changes.data.files.length
      : undefined;
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => {
        if (value === "preview" || value === "files" || value === "changes" || value === "logs")
          onTab(value);
      }}
      aria-label="Workbench"
      className="h-full min-w-0 flex-1"
    >
      <div className="flex h-bar min-w-0 flex-none items-center gap-1 border-b pr-2 pl-2.5">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Back to the conversation"
          className="md:hidden"
          onClick={onBack}
        >
          <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} />
        </Button>
        <TabsList>
          <TabsTrigger value="preview">Preview</TabsTrigger>
          <TabsTrigger value="files">Files</TabsTrigger>
          <TabsTrigger value="changes">
            Changes{changeCount ? <TabsCount>{changeCount}</TabsCount> : null}
          </TabsTrigger>
          <TabsTrigger value="logs">Logs</TabsTrigger>
        </TabsList>
        <span className="flex-1" />
        {shown ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="chip">
                Revision {shown.number}
                <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-w-80">
              <DropdownMenuRadioGroup
                value={String(shown.number)}
                onValueChange={(value) => props.onRevision(Number(value))}
              >
                {revisions.map((revision) => (
                  <DropdownMenuRadioItem key={revision.number} value={String(revision.number)}>
                    <span className="min-w-0 flex-1 truncate">
                      Revision {revision.number} · {revision.title}
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <TabsContent value="preview">
        <PreviewPane
          phase={phase}
          loading={loading}
          shown={shown}
          pendingRevision={props.pendingRevision}
          renderPreview={props.renderPreview ?? defaultRenderPreview}
        />
      </TabsContent>
      <TabsContent value="files">
        <FilesPane
          phase={phase}
          loading={loading}
          files={props.files}
          onOpenFile={props.onOpenFile}
        />
      </TabsContent>
      <TabsContent value="changes">
        <ChangesPane
          phase={phase}
          loading={loading}
          changes={props.changes}
          pendingRevision={props.pendingRevision}
        />
      </TabsContent>
      <TabsContent value="logs">
        <LogsPane
          phase={phase}
          loading={loading}
          log={props.log}
          pendingRevision={props.pendingRevision}
        />
      </TabsContent>
    </Tabs>
  );
}
