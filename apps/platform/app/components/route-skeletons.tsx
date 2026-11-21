import { Skeleton } from "@/components/ui/skeleton";
import { TranscriptSkeleton } from "@/features/workspace/components/transcript";
import { stageTabs } from "@/features/workspace/shell-context";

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
 * /p/$projectId — the WorkspaceView layout itself: the chat column (app bar, transcript
 * skeleton, composer) and the stage beside it (bar, then the preview canvas). Phones show the
 * app bar, the Chat / Preview toggle and the chat, so the swap changes nothing but content.
 */
export function TaskConversationSkeleton() {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row" aria-busy="true">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:w-105 md:max-w-1/2 md:min-w-80 md:flex-none md:border-r">
        {/* AppHeader: the phone sidebar toggle, the status glyph and title, the menu's slot. */}
        <div className="flex h-(--header-height) min-w-0 shrink-0 items-center gap-1 border-b px-2">
          <Skeleton className="size-11 rounded-lg md:hidden" />
          <div className="flex min-w-0 flex-1 items-center gap-2 px-1.5">
            <Skeleton className="size-3.5 rounded-sm" />
            <Skeleton className="h-4 w-40" />
          </div>
          <Skeleton className="size-8 rounded-lg max-md:size-11" />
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
      <div className="hidden min-h-0 min-w-0 flex-1 flex-col md:flex">
        <div className="flex h-(--header-height) min-w-0 flex-none items-center gap-1.5 border-b px-2.5">
          <div className="flex gap-0.5 rounded-lg bg-track p-0.5 shadow-track">
            {stageTabs.map((tab) => (
              <Skeleton key={tab} className="h-7 w-20 rounded-md" />
            ))}
          </div>
          <span className="flex-1" />
          <Skeleton className="h-8 w-20 rounded-lg" />
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 bg-surface-sunken p-4.5">
          <Skeleton className="h-full rounded-lg" />
        </div>
      </div>
    </div>
  );
}
