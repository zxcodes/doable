import type { ComponentProps } from "react";

import { SidebarStatusRing } from "@/components/ui/sidebar";

import { threadStatus, type ProjectStatus } from "../model";

const glyphState = {
  "not-started": "not_started",
  starting: "working",
  working: "working",
  ready: "ready",
  stopped: "ready",
  failed: "failed",
  limited: "limited",
} as const satisfies Record<ProjectStatus, ComponentProps<typeof SidebarStatusRing>["state"]>;

/** An app's status as the sidebar shows it, so the header, hero and list agree. */
export function ThreadStatusGlyph({
  status,
  label = threadStatus[status].label,
  className,
}: {
  status: ProjectStatus;
  label?: string;
  /** Placement only. */
  className?: string;
}) {
  return <SidebarStatusRing state={glyphState[status]} aria-label={label} className={className} />;
}

/**
 * A race's two statuses as overlapping rings, Claude's then Codex's, each with its own name, so
 * the header and lists show the race once (DESIGN.md "Race page").
 */
export function RaceStatusRings({
  claude,
  codex,
}: {
  claude: ProjectStatus;
  codex: ProjectStatus;
}) {
  return (
    <span className="flex shrink-0 items-center">
      <ThreadStatusGlyph status={claude} label={`Claude: ${threadStatus[claude].label}`} />
      <ThreadStatusGlyph
        status={codex}
        label={`Codex: ${threadStatus[codex].label}`}
        className="-ml-1"
      />
    </span>
  );
}
