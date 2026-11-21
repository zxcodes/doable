import { Add01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { NavUser } from "@/components/nav-user";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { StatusMark } from "@/components/ui/status-mark";
import { threadStatus, type ThreadSummary } from "@/features/workspace/model";
import { cn } from "@/lib/utils";

const DAY = 24 * 60 * 60 * 1000;
const weekday = new Intl.DateTimeFormat("en", { weekday: "short" });
const dayMonth = new Intl.DateTimeFormat("en", { day: "numeric", month: "short" });

function dayGroup(updatedAt: string, now: number) {
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  const time = Date.parse(updatedAt);
  if (time >= startOfToday) return "Today";
  if (time >= startOfToday - DAY) return "Yesterday";
  if (time >= startOfToday - 6 * DAY) return "Earlier this week";
  return "Older";
}

function age(thread: ThreadSummary, now: number) {
  if (thread.status === "working") return "now";
  const group = dayGroup(thread.updatedAt, now);
  const time = Date.parse(thread.updatedAt);
  if (group === "Today") {
    const minutes = Math.floor((now - time) / 60_000);
    if (minutes < 1) return "now";
    return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`;
  }
  return (group === "Older" ? dayMonth : weekday).format(time);
}

const rowClass =
  "relative flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-ui text-sidebar-foreground outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring max-md:gap-2.5 md:min-h-8";
const currentRowClass = "bg-plate shadow-plate hover:bg-plate";

/**
 * One row per thread, newest first, grouped by day.
 */
export function AppSidebar({
  threads,
  currentId,
  draft,
  owner,
  now,
  onNavigate,
}: {
  threads: ThreadSummary[];
  /** The open thread, if any. */
  currentId?: string;
  /** A new, unsent thread is open. */
  draft: boolean;
  owner: { name: string; image: string | null };
  /** The clock rows are grouped and aged against. */
  now: number;
  /** Closes the phone sheet after a row is chosen. */
  onNavigate?: () => void;
}) {
  const [query, setQuery] = useState<string | null>(null);
  const visible =
    query === null
      ? threads
      : threads.filter((thread) => thread.title.toLowerCase().includes(query.toLowerCase()));
  const groups = new Map<string, ThreadSummary[]>();
  for (const thread of visible) {
    const group = dayGroup(thread.updatedAt, now);
    groups.set(group, [...(groups.get(group) ?? []), thread]);
  }

  return (
    <nav
      aria-label="Threads"
      className="flex h-full min-h-0 w-full flex-col text-sidebar-foreground"
    >
      <div className="flex h-bar flex-none items-center gap-2.25 px-4 text-wordmark font-semibold">
        <StatusMark status="published" size="brand" tone="ink" surface="canvas" label="Doable" />
        Doable
      </div>
      <div className="flex flex-none gap-1.5 px-3 pt-1 pb-2.5">
        <Button asChild variant="outline" size="sm" className="flex-1">
          <Link to="/" onClick={onNavigate}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} />
            New thread
          </Link>
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Search threads"
          aria-pressed={query !== null}
          onClick={() => setQuery(query === null ? "" : null)}
        >
          <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} />
        </Button>
      </div>
      {query === null ? null : (
        <div className="flex-none px-3 pb-2">
          <input
            aria-label="Search threads"
            placeholder="Search threads"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-8 w-full rounded-control bg-plate px-2.5 text-ui shadow-panel outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-2">
        {draft ? (
          <div aria-current="page" className={cn(rowClass, currentRowClass, "mt-1.5")}>
            <StatusMark status="not-started" tone="faint" surface="plate" />
            <span className="min-w-0 flex-1 truncate">New thread</span>
          </div>
        ) : null}
        {[...groups].map(([group, rows]) => (
          <section key={group} aria-label={group}>
            <h2 className="px-2 pt-3.5 pb-1 text-xs font-normal text-faint">{group}</h2>
            {rows.map((thread) => {
              const current = thread.id === currentId;
              return (
                <Link
                  key={thread.id}
                  to="/p/$projectId"
                  params={{ projectId: thread.id }}
                  onClick={onNavigate}
                  aria-current={current ? "page" : undefined}
                  aria-label={`${thread.title} — ${threadStatus[thread.status].label}`}
                  title={`${thread.title}\n${threadStatus[thread.status].label}`}
                  className={cn(rowClass, current && currentRowClass)}
                >
                  <StatusMark
                    {...threadStatus[thread.status]}
                    tone={thread.status === "working" || current ? "ink" : "faint"}
                    surface={current ? "plate" : "canvas"}
                  />
                  <span className="min-w-0 flex-1 truncate max-md:text-sm">{thread.title}</span>
                  <span
                    aria-hidden
                    className="shrink-0 text-xs font-normal text-faint tabular-nums"
                  >
                    {age(thread, now)}
                  </span>
                </Link>
              );
            })}
          </section>
        ))}
        {query !== null && !visible.length ? (
          <p className="px-2 pt-3.5 text-xs text-faint">No threads match.</p>
        ) : null}
      </div>
      <div className="flex flex-none flex-col gap-1 pb-1">
        <Separator />
        <NavUser user={owner} />
      </div>
    </nav>
  );
}
