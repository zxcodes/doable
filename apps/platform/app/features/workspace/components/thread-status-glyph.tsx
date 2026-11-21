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
export function ThreadStatusGlyph({ status }: { status: ProjectStatus }) {
  return <SidebarStatusRing state={glyphState[status]} aria-label={threadStatus[status].label} />;
}
