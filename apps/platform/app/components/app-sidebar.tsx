import {
  Add01Icon,
  Logout03Icon,
  PaintBoardIcon,
  PlugSocketIcon,
  Search01Icon,
  UnfoldMoreIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { colorThemes } from "@/components/theme-config";
import { useTheme } from "@/components/theme-context";
import { ThemeSwatch } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusMark } from "@/components/ui/status-mark";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { activeConnection, threadStatus, type ThreadSummary } from "@/features/workspace/model";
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

function AccountMenu({ name }: { name: string }) {
  const signOut = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!response.ok) throw new Error("Signing out failed. Try again.");
    },
    onSuccess: () => window.location.replace("/sign-in"),
    onError: (error) => toast.error(error.message),
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          className="min-w-0 flex-1 justify-start"
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Account menu for ${name}`}
        >
          <span
            aria-hidden
            className="grid size-5 flex-none place-items-center rounded-full bg-plate text-2xs font-semibold"
          >
            {name.charAt(0).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1 truncate text-left">{name}</span>
          <HugeiconsIcon icon={UnfoldMoreIcon} strokeWidth={1.75} data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="w-(--radix-dropdown-menu-trigger-width) min-w-44"
        side="top"
        align="start"
      >
        <DropdownMenuLabel>
          <span className="truncate">{name}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem disabled={signOut.isPending} onSelect={() => signOut.mutate()}>
            <HugeiconsIcon icon={Logout03Icon} strokeWidth={1.75} /> Sign out
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const modes = ["system", "light", "dark"] as const;

function AppearanceMenu() {
  const { preference, setPreference, colorTheme, setColorTheme } = useTheme();
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Appearance">
              <HugeiconsIcon icon={PaintBoardIcon} strokeWidth={1.75} />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Appearance</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="end">
        <DropdownMenuLabel>Mode</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={preference}>
          {modes.map((mode) => (
            <DropdownMenuRadioItem key={mode} value={mode} onSelect={() => setPreference(mode)}>
              <span className="capitalize">{mode}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={colorTheme}>
          {colorThemes.map((theme) => (
            <DropdownMenuRadioItem
              key={theme.value}
              value={theme.value}
              onSelect={() => setColorTheme(theme.value)}
            >
              <ThemeSwatch colorTheme={theme.value} />
              {theme.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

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
  owner: { name: string };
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
      <div className="flex-none border-t border-faint/20 px-2 pt-1.5 pb-2">
        <div className={cn(rowClass, "hover:bg-transparent")}>
          <HugeiconsIcon
            icon={PlugSocketIcon}
            strokeWidth={1.75}
            className="size-4 text-muted-foreground"
          />
          <span className="min-w-0 flex-1 truncate">Connections</span>
          <span className="text-2xs text-faint">{activeConnection.provider}</span>
        </div>
        <div className="flex min-w-0 items-center gap-1 px-1">
          <AccountMenu name={owner.name} />
          <AppearanceMenu />
        </div>
      </div>
    </nav>
  );
}
