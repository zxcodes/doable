export type ProjectStatus =
  | "not-started"
  | "starting"
  | "working"
  | "ready"
  | "stopped"
  | "failed"
  | "limited";

export const threadStatus = {
  "not-started": { status: "not-started", label: "Not started" },
  starting: { status: "working", label: "Starting workspace" },
  working: { status: "working", label: "Working" },
  ready: { status: "published", label: "Ready to review" },
  stopped: { status: "published", label: "Ready to review" },
  failed: { status: "failed", label: "Failed" },
  limited: { status: "limited", label: "Limited" },
} as const satisfies Record<ProjectStatus, { status: string; label: string }>;

const agentNames = { claude: "Claude Code", codex: "Codex" } as const satisfies Record<
  ThreadSummary["agent"],
  string
>;

/** "Claude Code · Working": an app's agent and state, as its status ring is named. */
export function agentStatusLabel(agent: ThreadSummary["agent"], status: ProjectStatus) {
  return `${agentNames[agent]} · ${threadStatus[status].label}`;
}

export type ThreadSummary = {
  id: string;
  title: string;
  status: ProjectStatus;
  updatedAt: string;
  agent: ProjectView["agent"];
  /** Set while the app is one side of an active race; lists show the race as one row. */
  race?: ProjectRace;
};

/** One side of an active race: two apps from one prompt, Claude's and Codex's. */
export type ProjectRace = { id: string; side: ProjectView["agent"] };

/** An active race: its title and the two apps, one per agent. */
export type RaceView = { id: string; title: string } & Record<ProjectView["agent"], string>;

export type ProjectView = {
  id: string;
  title: string;
  agent: "claude" | "codex";
  status: ProjectStatus;
  race?: ProjectRace;
  limit?: { until: string; resumeAtReset: false } | null;
  repository?: string;
  repositorySha?: string;
};
