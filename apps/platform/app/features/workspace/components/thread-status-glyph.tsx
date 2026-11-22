import type { ComponentProps } from "react";

import { SidebarStatusRing } from "@/components/ui/sidebar";

import { agentStatusLabel, threadStatus, type ProjectStatus, type ThreadSummary } from "../model";
import { raceStatus, raceStatusLabel } from "../race";
import { HarnessMark } from "./harness-mark";

type Agent = ThreadSummary["agent"];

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
 * An app as the sidebar row shows it (DESIGN.md "Status rings"): the agent's mark inside the
 * ring of its status, named for both.
 */
export function AgentStatusRing({
  agent,
  status,
  className,
}: {
  agent: Agent;
  status: ProjectStatus;
  /** Placement only. */
  className?: string;
}) {
  return (
    <SidebarStatusRing
      state={glyphState[status]}
      aria-label={agentStatusLabel(agent, status)}
      className={className}
    >
      <HarnessMark harness={agent} />
    </SidebarStatusRing>
  );
}

/**
 * A race as its sidebar row shows it (DESIGN.md "Status rings"): both marks in one pill ring with
 * the race's status, named for both sides.
 */
export function RaceStatusPill({ claude, codex }: Record<Agent, ProjectStatus>) {
  return (
    <SidebarStatusRing
      state={glyphState[raceStatus({ claude, codex })]}
      shape="pill"
      aria-label={raceStatusLabel({ claude, codex })}
    >
      <HarnessMark harness="claude" />
      <HarnessMark harness="codex" />
    </SidebarStatusRing>
  );
}
