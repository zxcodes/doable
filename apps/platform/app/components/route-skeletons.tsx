import { useParams } from "@tanstack/react-router";
import { useContext } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { TranscriptSkeleton } from "@/features/workspace/components/transcript";
import { ShellContext, stageTabs } from "@/features/workspace/shell-context";
import { cn } from "@/lib/utils";

/**
 * Pending-state skeletons. Each one mirrors the real rendered layout of the route
 * it stands in for — same containers, spacing, and control shapes — so the swap
 * to real content does not jump. Keep them in sync with the routes.
 */

/** The composer InputGroup (`variant="composer"`) as a thread shows it. */
function ComposerCardSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-none flex-col gap-2">
      <div className="flex min-h-32 flex-col rounded-2xl bg-surface-sunken px-3 pt-3.5 pb-2.5 shadow-raised">
        {/* Input region grows; the placeholder sits at the top-left. */}
        <div className="flex-1">
          <Skeleton className="h-5 w-56" />
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            <Skeleton className="size-11 md:size-8" />
            <Skeleton className="h-8 w-16" />
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="size-11 md:size-8" />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * /p/$projectId — the WorkspaceView layout itself: the chat (app bar, transcript skeleton,
 * composer) across the panel, and the stage beside it only when that app's stage was left open
 * this session. Phones show the app bar, the Chat / Preview toggle and the chat, so the swap
 * changes nothing but content.
 */
export function TaskConversationSkeleton() {
  const projectId = useParams({ strict: false, select: (params) => params.projectId });
  const shell = useContext(ShellContext);
  const stageOpen = !!projectId && !!shell?.stageViews[projectId]?.open;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row" aria-busy="true">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* AppHeader: the phone sidebar toggle, the status glyph and title, Ship, menu, stage toggle. */}
        <div className="flex h-(--header-height) min-w-0 shrink-0 items-center gap-1 border-b px-2">
          <Skeleton className="size-11 rounded-lg md:hidden" />
          <div className="flex min-w-0 flex-1 items-center gap-2 px-1.5">
            <Skeleton className="size-3.5 rounded-sm" />
            <Skeleton className="h-4 w-40" />
          </div>
          <Skeleton className="h-6 w-16 rounded-md max-md:size-11" />
          <Skeleton className="size-8 rounded-lg max-md:size-11" />
          <Skeleton className="size-8 rounded-lg max-md:hidden" />
        </div>
        <div className="flex justify-center pt-2 md:hidden">
          <Skeleton className="h-12 w-44 rounded-lg" />
        </div>
        <TranscriptSkeleton />
        <div className="flex-none px-2.5 pt-2 pb-2.5 md:px-5.5 md:pb-4.5">
          <div className="mx-auto flex max-w-column flex-col">
            <ComposerCardSkeleton />
          </div>
        </div>
      </div>
      {stageOpen ? (
        <div className="hidden min-h-0 min-w-90 flex-col border-l md:flex md:w-[45%]">
          <div className="flex h-(--header-height) min-w-0 flex-none items-center gap-1.5 border-b px-2.5">
            <div className="flex gap-0.5 rounded-lg bg-track p-0.5 shadow-track">
              {stageTabs.map((tab) => (
                <Skeleton key={tab} className="h-7 w-20 rounded-md" />
              ))}
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-3 bg-surface-sunken p-4.5">
            <Skeleton className="h-full rounded-lg" />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function RaceLaneSkeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-panel bg-card shadow-panel",
        className,
      )}
    >
      <div className="flex h-11 shrink-0 items-center gap-2 border-b pr-2.5 pl-3">
        <Skeleton className="size-4 rounded-sm" />
        <Skeleton className="h-3.5 w-24" />
        <span className="min-w-0 flex-1" />
        <Skeleton className="size-3.5 rounded-full" />
      </div>
      <div className="flex h-8 shrink-0 items-center border-b px-3">
        <Skeleton className="h-3 w-40" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col bg-surface-sunken p-4.5">
        <Skeleton className="h-full rounded-lg" />
      </div>
      <div className="flex shrink-0 items-center gap-1 border-t px-2 py-1.5">
        <Skeleton className="h-6 w-16 rounded-md" />
      </div>
    </div>
  );
}

/**
 * /race/$raceId — the race page's layout: the header with both rings, the prompt strip, two
 * lanes (one on phones, under the Claude / Codex switch) and the shared composer.
 */
export function RaceSkeleton() {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" aria-busy="true">
      <div className="flex h-(--header-height) min-w-0 shrink-0 items-center gap-1 border-b px-2">
        <Skeleton className="size-11 rounded-lg md:hidden" />
        <div className="flex min-w-0 flex-1 items-center gap-2 px-1.5">
          <Skeleton className="h-3.5 w-6 rounded-sm" />
          <Skeleton className="h-4 w-40" />
        </div>
        <Skeleton className="size-8 rounded-lg max-md:size-11" />
      </div>
      <div className="shrink-0 border-b px-3.5 py-2">
        <Skeleton className="h-4 w-2/3" />
      </div>
      <div className="flex justify-center pt-2 md:hidden">
        <Skeleton className="h-12 w-44 rounded-lg" />
      </div>
      <div className="flex min-h-0 flex-1 gap-2.5 bg-background p-2.5">
        <RaceLaneSkeleton />
        <RaceLaneSkeleton className="max-md:hidden" />
      </div>
      <div className="flex-none px-2.5 pt-2 pb-2.5 md:px-5.5 md:pb-4.5">
        <div className="mx-auto flex max-w-column flex-col">
          <ComposerCardSkeleton />
        </div>
      </div>
    </div>
  );
}

/**
 * `?voice=true` on an app or a race — voice mode's one screen: the app bar, the orb's place, a
 * caption line and the two controls under it.
 */
export function VoiceSkeleton() {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" aria-busy="true">
      <div className="flex h-(--header-height) min-w-0 shrink-0 items-center gap-1 border-b px-2">
        <Skeleton className="size-11 rounded-lg md:hidden" />
        <div className="flex min-w-0 flex-1 items-center gap-2 px-1.5">
          <Skeleton className="size-3.5 rounded-sm" />
          <Skeleton className="h-4 w-40" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-5 pt-2 pb-7">
        <Skeleton className="size-44 rounded-full md:size-56" />
        <Skeleton className="mt-1 h-3 w-20" />
        <div className="mt-2.5 flex h-42 w-full max-w-150 flex-col items-center justify-start gap-2 max-md:h-38">
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
        <div className="mt-4 flex h-9 items-center gap-2">
          <Skeleton className="h-9 w-36 rounded-lg" />
        </div>
        <div className="mt-3 flex items-center gap-4.5">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-4 w-20" />
        </div>
      </div>
    </div>
  );
}
