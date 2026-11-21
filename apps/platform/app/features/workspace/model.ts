/** The runtime supports one connection today; its subscription selects the model. */
export const activeConnection = { harness: "Claude Code", provider: "Claude subscription" };

export type ProjectStatus = "not-started" | "working" | "ready" | "stopped" | "failed" | "limited";

export const threadStatus = {
  "not-started": { status: "not-started", label: "Not started" },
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
};

export type ProjectView = {
  id: string;
  title: string;
  status: ProjectStatus;
  limit?: { until: string; resumeAtReset: false } | null;
  repository?: string;
  repositorySha?: string;
};
