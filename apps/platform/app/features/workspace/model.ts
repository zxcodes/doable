/** The runtime supports one connection today; its subscription selects the model. */
export const activeConnection = { harness: "Claude Code", provider: "Claude subscription" };

export type ProjectStatus = "not-started" | "working" | "ready" | "stopped" | "failed";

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
  repository?: string;
  repositorySha?: string;
};
