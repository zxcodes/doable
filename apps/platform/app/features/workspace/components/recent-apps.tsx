import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { Item, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";

import { projectsQueryOptions } from "../queries";
import { ThreadStatusGlyph } from "./thread-status-glyph";

/** "Just now", "4 min ago", "2 hours ago", "3 days ago", else the date. */
function relativeTime(iso: string, now: number) {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ${days === 1 ? "day" : "days"} ago`;
  return new Date(then).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const grid = "grid grid-cols-2 gap-2.5 px-2.5 md:grid-cols-3 md:px-5.5";

/** The three most recently active apps under the new-app composer; nothing when there are none. */
export function RecentApps() {
  // The workspace layout warms and refreshes this list for the sidebar.
  const projects = useQuery(projectsQueryOptions());
  if (projects.isPending)
    return (
      <div className={grid} aria-busy="true" aria-label="Loading recent apps">
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} className="h-16 rounded-xl" />
        ))}
      </div>
    );
  const recent = [...(projects.data ?? [])]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 3);
  if (!recent.length) return null;
  // Relative to when the list was read, so server and client agree.
  const now = projects.dataUpdatedAt;
  return (
    <section aria-labelledby="recent-apps" className="flex flex-col gap-2">
      <h2 id="recent-apps" className="px-2.5 text-sm font-medium md:px-5.5">
        Recent apps
      </h2>
      <div className={grid}>
        {recent.map((thread) => (
          <Item key={thread.id} asChild variant="outline" size="sm">
            <Link to="/p/$projectId" params={{ projectId: thread.id }}>
              <ItemMedia>
                <ThreadStatusGlyph status={thread.status} />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>
                  <span className="truncate">{thread.title}</span>
                </ItemTitle>
                <time
                  dateTime={thread.updatedAt}
                  title={new Date(thread.updatedAt).toLocaleString()}
                  suppressHydrationWarning
                  className="text-xs text-muted-foreground tabular-nums"
                >
                  {relativeTime(thread.updatedAt, now)}
                </time>
              </ItemContent>
            </Link>
          </Item>
        ))}
      </div>
    </section>
  );
}
