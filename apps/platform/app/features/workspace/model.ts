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

export type ThreadSummary = {
  id: string;
  title: string;
  status: ProjectStatus;
  updatedAt: string;
  agent: ProjectView["agent"];
};

export type ProjectView = {
  id: string;
  title: string;
  agent: "claude" | "codex";
  status: ProjectStatus;
  limit?: { until: string; resumeAtReset: false } | null;
  repository?: string;
  repositorySha?: string;
};
