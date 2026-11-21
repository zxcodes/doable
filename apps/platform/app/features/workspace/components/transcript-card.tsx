import type { IconSvgElement } from "@hugeicons/react";
import { Slot } from "radix-ui";
import type { ReactElement, ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";

export interface ChildStatus {
  tone: StatusTone;
  label: string;
  /** Overrides the tone's glyph, as a pull request's state does. */
  icon?: IconSvgElement;
}

/**
 * One transcript card (Arc `agent-orchestrator`): a delegated thread, a repository or a pull
 * request. Mark, title and status on the first line; muted metadata and the single action
 * beneath, the action staying on that line at every width while the metadata truncates.
 */
export function TranscriptCard({
  mark,
  title,
  titleLink,
  detail,
  status,
  action,
  children,
}: {
  mark?: ReactNode;
  title: string;
  /** An anchor or router Link holding the title; it gets the title's type and hit area. */
  titleLink?: ReactElement;
  detail?: ReactNode;
  status?: ChildStatus;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Card size="sm" className="w-full min-w-0">
      <CardContent className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {mark}
          {titleLink ? (
            <Slot.Root
              className="min-w-0 flex-1 truncate rounded-sm text-sm font-medium outline-none hover:text-foreground/75 focus-visible:ring-2 focus-visible:ring-ring/50 max-md:-my-3 max-md:py-3"
              title={title}
            >
              {titleLink}
            </Slot.Root>
          ) : (
            <span className="min-w-0 flex-1 truncate text-sm font-medium" title={title}>
              {title}
            </span>
          )}
          {status ? (
            <StatusBadge tone={status.tone} icon={status.icon}>
              {status.label}
            </StatusBadge>
          ) : null}
        </div>
        {detail || action ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{detail}</p>
            {action}
          </div>
        ) : null}
        {children}
      </CardContent>
    </Card>
  );
}
