import { Add01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type ComponentProps, type KeyboardEvent } from "react";

import { BrandMark } from "@/components/brand-mark";
import { NavUser } from "@/components/nav-user";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupCount,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProjectChevron,
  SidebarProjectHeader,
  SidebarProjectLabel,
  SidebarSeparator,
  SidebarStatusRing,
  SidebarThreadLink,
  SidebarThreadRow,
  SidebarThreadStatus,
  SidebarThreadText,
  SidebarThreadTime,
  SidebarThreadTitle,
  SidebarThreadTrailing,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { useSidebar } from "@/components/ui/sidebar-context";
import { Skeleton } from "@/components/ui/skeleton";
import { HarnessMark } from "@/features/workspace/components/harness-mark";
import { threadStatus, type ProjectStatus, type ThreadSummary } from "@/features/workspace/model";
import {
  appListEntries,
  entryTitle,
  entryUpdatedAt,
  raceSides,
  type AppListEntry,
} from "@/features/workspace/race";

const agentNames = { claude: "Claude Code", codex: "Codex" } as const satisfies Record<
  ThreadSummary["agent"],
  string
>;

const DAY = 24 * 60 * 60 * 1000;

function dayGroup(updatedAt: string, now: number) {
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  const time = Date.parse(updatedAt);
  if (time >= startOfToday) return "Today";
  if (time >= startOfToday - DAY) return "Yesterday";
  if (time >= startOfToday - 6 * DAY) return "Earlier this week";
  return "Older";
}

/** Compact relative timestamp for thread rows — "now", "4m", "2h", "3d", else the date. */
function relativeTime(iso: string, now: number) {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const delta = now - then;
  if (delta < 60_000) return "now";
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h`;
  if (delta < 7 * 86_400_000) return `${Math.floor(delta / 86_400_000)}d`;
  return new Date(then).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const statusRing = {
  "not-started": "not_started",
  starting: "working",
  working: "working",
  ready: "ready",
  stopped: "ready",
  failed: "failed",
  limited: "limited",
} as const satisfies Record<ProjectStatus, ComponentProps<typeof SidebarStatusRing>["state"]>;

/**
 * A race's one status for its pill: working while either side works, then failed, limited,
 * ready, and not started only when neither side has started.
 */
const raceStatusOrder = [
  "starting",
  "working",
  "failed",
  "limited",
  "ready",
  "stopped",
  "not-started",
] as const satisfies readonly ProjectStatus[];

function raceStatus(sides: Record<"claude" | "codex", { status: ProjectStatus }>) {
  return (
    raceStatusOrder.find((status) => raceSides.some((side) => sides[side].status === status)) ??
    "not-started"
  );
}

/** A failed list load: its toast offers Retry; the empty list says apps are unavailable. */
export type SidebarError = {
  message: string;
  onRetry: () => void;
};

function RelativeThreadTime({ iso }: { iso: string }) {
  // The clock is an input, not a re-render trigger: the React Compiler caches the label by
  // its inputs, so a tick the label never reads would leave "now" on screen for hours.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  return (
    <SidebarThreadTime
      dateTime={iso}
      title={new Date(iso).toLocaleString()}
      // Server and client can compute the label across a minute boundary.
      suppressHydrationWarning
    >
      {relativeTime(iso, now)}
    </SidebarThreadTime>
  );
}

/** "Building" or "Failed" in place of the time while that is the news; otherwise the time. */
function ThreadTrailing({ status, iso }: { status: ProjectStatus; iso: string }) {
  if (status === "working" || status === "starting")
    return <SidebarThreadStatus tone="working">Building</SidebarThreadStatus>;
  if (status === "failed") return <SidebarThreadStatus tone="failed">Failed</SidebarThreadStatus>;
  return <RelativeThreadTime iso={iso} />;
}

function ThreadRow({ thread, active }: { thread: ThreadSummary; active: boolean }) {
  const { setOpenMobile } = useSidebar();
  const status = `${agentNames[thread.agent]} · ${threadStatus[thread.status].label}`;
  return (
    <SidebarMenuItem>
      <SidebarThreadRow isActive={active}>
        <SidebarThreadLink asChild>
          <Link
            to="/p/$projectId"
            params={{ projectId: thread.id }}
            data-task-link={thread.id}
            aria-current={active ? "page" : undefined}
            aria-label={`${thread.title} — ${status}`}
            title={`${thread.title}\n${status}`}
            onClick={() => setOpenMobile(false)}
          >
            <SidebarStatusRing state={statusRing[thread.status]} aria-label={status}>
              <HarnessMark harness={thread.agent} />
            </SidebarStatusRing>
            <SidebarThreadText>
              <SidebarThreadTitle>{thread.title}</SidebarThreadTitle>
            </SidebarThreadText>
          </Link>
        </SidebarThreadLink>
        <SidebarThreadTrailing>
          <ThreadTrailing status={thread.status} iso={thread.updatedAt} />
        </SidebarThreadTrailing>
      </SidebarThreadRow>
    </SidebarMenuItem>
  );
}

/** An active race as one row: both rings, the title marked as a race, to the race page. */
function RaceRow({
  race,
  active,
}: {
  race: Extract<AppListEntry, { kind: "race" }>;
  active: boolean;
}) {
  const { setOpenMobile } = useSidebar();
  const title = entryTitle(race);
  const status = `${agentNames.claude} · ${threadStatus[race.sides.claude.status].label}, ${agentNames.codex} · ${threadStatus[race.sides.codex.status].label}`;
  const combined = raceStatus(race.sides);
  return (
    <SidebarMenuItem>
      <SidebarThreadRow isActive={active}>
        <SidebarThreadLink asChild>
          <Link
            to="/race/$raceId"
            params={{ raceId: race.id }}
            data-task-link={race.id}
            data-race-link=""
            aria-current={active ? "page" : undefined}
            aria-label={`${title} — ${status}`}
            title={`${title}\n${status}`}
            onClick={() => setOpenMobile(false)}
          >
            <SidebarStatusRing state={statusRing[combined]} shape="pill" aria-label={status}>
              <HarnessMark harness="claude" />
              <HarnessMark harness="codex" />
            </SidebarStatusRing>
            <SidebarThreadText>
              <SidebarThreadTitle>{title}</SidebarThreadTitle>
            </SidebarThreadText>
          </Link>
        </SidebarThreadLink>
        <SidebarThreadTrailing>
          <ThreadTrailing status={combined} iso={race.updatedAt} />
        </SidebarThreadTrailing>
      </SidebarThreadRow>
    </SidebarMenuItem>
  );
}

function ThreadDayGroup({
  label,
  threads,
  currentId,
}: {
  label: string;
  threads: AppListEntry[];
  currentId?: string;
}) {
  const [open, setOpen] = useState(true);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <SidebarGroup variant="project">
        <SidebarProjectHeader>
          <SidebarProjectLabel asChild>
            <CollapsibleTrigger
              aria-label={`${label}, ${threads.length} ${threads.length === 1 ? "app" : "apps"}`}
            >
              <span className="truncate">{label}</span>
              <SidebarGroupCount>{threads.length}</SidebarGroupCount>
              <SidebarProjectChevron />
            </CollapsibleTrigger>
          </SidebarProjectLabel>
        </SidebarProjectHeader>
        <CollapsibleContent>
          <SidebarMenu aria-label={label} className="gap-0.5">
            {threads.map((entry) =>
              entry.kind === "race" ? (
                <RaceRow
                  key={entry.id}
                  race={entry}
                  // The race page, or either side opened as a normal app page.
                  active={
                    entry.id === currentId ||
                    raceSides.some((side) => entry.sides[side].id === currentId)
                  }
                />
              ) : (
                <ThreadRow
                  key={entry.thread.id}
                  thread={entry.thread}
                  active={entry.thread.id === currentId}
                />
              ),
            )}
          </SidebarMenu>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  );
}

function ThreadListSkeleton() {
  return (
    <div role="status" aria-label="Loading apps" className="flex flex-col gap-0.5 px-2">
      <div className="flex h-8 items-center gap-2 px-2">
        <Skeleton className="size-4 shrink-0 rounded-sm" />
        <Skeleton className="h-3 w-24" />
      </div>
      {["w-3/4", "w-2/3", "w-1/2", "w-3/5"].map((width) => (
        <div key={width} className="flex h-8 items-center gap-2 px-2">
          <Skeleton className="size-5.5 shrink-0 rounded-full" />
          <div className={width}>
            <Skeleton className="h-3 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

function ThreadListMessage({ children }: { children: string }) {
  return (
    <Empty size="xs">
      <EmptyHeader>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function adjacentThreadLink(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented) return null;
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return null;
  const target = event.target;
  if (!(target instanceof HTMLAnchorElement) || !target.dataset.taskLink) return null;
  const links = Array.from(
    event.currentTarget.querySelectorAll<HTMLAnchorElement>("a[data-task-link]"),
  );
  const next = links[links.indexOf(target) + (event.key === "ArrowDown" ? 1 : -1)];
  if (!next?.dataset.taskLink) return null;
  event.preventDefault();
  next.focus();
  return { id: next.dataset.taskLink, race: next.dataset.raceLink !== undefined };
}

function ThreadList({
  threads,
  loading,
  error,
  query,
  currentId,
  now,
}: {
  threads: ThreadSummary[];
  loading: boolean;
  error: SidebarError | null;
  query: string | null;
  currentId?: string;
  now: number;
}) {
  const navigate = useNavigate();
  const entries = appListEntries(threads);
  const visible =
    query === null
      ? entries
      : entries.filter((entry) => entryTitle(entry).toLowerCase().includes(query.toLowerCase()));
  const groups = new Map<string, AppListEntry[]>();
  for (const entry of visible) {
    const group = dayGroup(entryUpdatedAt(entry), now);
    groups.set(group, [...(groups.get(group) ?? []), entry]);
  }

  let content;
  if (loading) content = <ThreadListSkeleton />;
  else if (!threads.length && error)
    content = <ThreadListMessage>Apps unavailable</ThreadListMessage>;
  else if (query !== null && threads.length && !visible.length)
    content = <ThreadListMessage>No apps match.</ThreadListMessage>;
  else
    content = [...groups].map(([group, rows]) => (
      <ThreadDayGroup key={group} label={group} threads={rows} currentId={currentId} />
    ));
  return (
    <SidebarGroup variant="scroll">
      <nav
        aria-label="Apps by day"
        className="flex flex-col gap-1 pb-2"
        onKeyDown={(event) => {
          const next = adjacentThreadLink(event);
          if (next?.race) void navigate({ to: "/race/$raceId", params: { raceId: next.id } });
          else if (next) void navigate({ to: "/p/$projectId", params: { projectId: next.id } });
        }}
      >
        {content}
      </nav>
    </SidebarGroup>
  );
}

/** Stable, so React focuses the field once when search opens rather than on every render. */
const focusOnMount = (node: HTMLInputElement | null) => node?.focus();

function ThreadSearch({
  query,
  onQueryChange,
}: {
  query: string;
  onQueryChange: (query: string | null) => void;
}) {
  return (
    <div className="pt-1 pb-2">
      <InputGroup size="touch">
        <InputGroupAddon>
          <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} />
        </InputGroupAddon>
        <InputGroupInput
          ref={focusOnMount}
          type="search"
          aria-label="Search apps"
          placeholder="Search apps"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") onQueryChange(null);
          }}
        />
      </InputGroup>
    </div>
  );
}

/**
 * The app sidebar (DESIGN.md "App sidebar"): brand, search and the sidebar toggle on top, then
 * New app, apps (threads internally) grouped by day, and the account menu at the bottom.
 */
export function AppSidebar({
  threads,
  loading,
  error,
  currentId,
  owner,
  now,
  ...props
}: Omit<ComponentProps<typeof Sidebar>, "children"> & {
  threads: ThreadSummary[];
  /** The thread list has not loaded yet. */
  loading: boolean;
  error: SidebarError | null;
  /** The open thread, if any. */
  currentId?: string;
  owner: ComponentProps<typeof NavUser>["user"];
  /** The clock rows are grouped by day against. */
  now: number;
}) {
  const { setOpenMobile } = useSidebar();
  const [query, setQuery] = useState<string | null>(null);

  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader className="p-0">
        <div className="flex h-(--header-height) shrink-0 items-center gap-0.5">
          <Link
            to="/"
            aria-label="Doable home"
            onClick={() => setOpenMobile(false)}
            className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-ui font-semibold outline-hidden transition-colors duration-150 ease-out hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset motion-reduce:transition-none md:h-8"
          >
            <BrandMark />
            <span className="truncate">Doable</span>
          </Link>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Search apps"
            aria-pressed={query !== null}
            title="Search apps"
            onClick={() => setQuery(query === null ? "" : null)}
          >
            <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} />
          </Button>
          <SidebarTrigger />
        </div>
      </SidebarHeader>

      <SidebarContent className="gap-0 overflow-hidden">
        <SidebarGroup variant="navigation">
          <SidebarMenu className="gap-0.5">
            <SidebarMenuItem>
              <SidebarMenuButton asChild variant="navigation" size="nav">
                <Link to="/" onClick={() => setOpenMobile(false)}>
                  <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} />
                  <span>New app</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
        {query === null ? null : <ThreadSearch query={query} onQueryChange={setQuery} />}
        <ThreadList
          threads={threads}
          loading={loading}
          error={error}
          query={query}
          currentId={currentId}
          now={now}
        />
      </SidebarContent>

      <SidebarFooter className="gap-1 p-0">
        <SidebarSeparator className="mx-0" />
        <NavUser user={owner} />
      </SidebarFooter>
    </Sidebar>
  );
}
