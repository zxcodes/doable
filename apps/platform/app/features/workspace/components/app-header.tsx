import type { ReactNode } from "react";

import { SidebarTrigger } from "@/components/ui/sidebar";
import { useSidebar } from "@/components/ui/sidebar-context";
import { cn } from "@/lib/utils";

import type { ProjectStatus } from "../model";
import { ThreadStatusGlyph } from "./thread-status-glyph";

/**
 * The chat column's header (the whole panel's bar on phones): the sidebar toggle while the
 * sidebar is hidden, the app's status and title, then its controls. Without a title (the new-app
 * page) it draws no rule.
 */
export function AppHeader({
  title,
  status,
  mark,
  subtitle,
  children,
}: {
  title?: string;
  status?: ProjectStatus;
  /** Drawn in place of the status ring (a race's two rings). */
  mark?: ReactNode;
  /** Muted words after the title, hidden on phones. */
  subtitle?: string;
  children?: ReactNode;
}) {
  const { open, isMobile } = useSidebar();
  const trigger = !open || isMobile;
  if (!title && !trigger && !children) return null;
  return (
    <header
      className={cn(
        "flex h-(--header-height) min-w-0 shrink-0 items-center gap-1 px-2",
        (title || children) && "border-b",
      )}
    >
      {trigger ? <SidebarTrigger /> : null}
      <div className="flex min-w-0 flex-1 items-center gap-2 px-1.5">
        {mark ?? (status ? <ThreadStatusGlyph status={status} /> : null)}
        {title ? (
          <h1 className="truncate text-ui font-medium" title={title}>
            {title}
          </h1>
        ) : null}
        {subtitle ? (
          <span className="shrink-0 text-xs text-faint-foreground max-md:hidden">{subtitle}</span>
        ) : null}
      </div>
      {children}
    </header>
  );
}
