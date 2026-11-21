import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** The admission greeting; static, so the skeleton shows the real one too. */
function NewTaskGreeting({ className }: { className?: string }) {
  return (
    <h2 className={cn("text-2xl font-semibold tracking-tight", className)}>
      What are we building?
    </h2>
  );
}

export function NewTaskBackdrop({
  children,
  opening,
}: {
  children: ReactNode;
  opening?: ReactNode;
}) {
  return (
    <div
      data-slot="new-task-backdrop"
      className="relative isolate flex min-h-0 flex-1 flex-col overflow-hidden md:overflow-y-auto"
    >
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col",
          !opening && "md:before:flex-1 md:after:flex-1",
        )}
      >
        <h1 className="sr-only">New thread</h1>
        {opening ?? (
          <>
            <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-4 text-center md:hidden">
              <NewTaskGreeting />
            </div>
            <NewTaskGreeting className="mb-6 hidden text-center md:block" />
          </>
        )}
        {children}
      </div>
    </div>
  );
}
