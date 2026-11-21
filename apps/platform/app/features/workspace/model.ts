import type { TranscriptItem } from "@doable/protocol/transcript";

/** The runtime supports one connection today; its subscription selects the model. */
export const activeConnection = { harness: "Claude Code", provider: "Claude subscription" };

/**
 * The workspace's UI data contract. Server functions return these shapes; components never read
 * storage records or provider frames directly.
 */

export type ProjectStatus = "not-started" | "working" | "published" | "failed";

/** One sidebar row. One thread builds one app (Sidebar A). */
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
  /** `owner/name`, once the first revision is pushed. */
  repository?: string;
  /** The runtime has accepted the turn but the sandbox is still starting. */
  phase?: "waking";
};

/** A commit GitHub accepted. The runtime's `gitSha` alone does not mean anything was pushed. */
export type GithubCommit = { sha: string; url: string };

/** A published revision, newest first in lists. */
export type Revision = {
  number: number;
  title: string;
  gitSha: string;
  createdAt: string;
  previewUrl: string;
  buildMs: number;
  githubCommit?: GithubCommit;
};

export type TurnOutcome =
  | {
      kind: "published";
      revision: number;
      gitSha: string;
      buildMs: number;
      githubCommit?: GithubCommit;
    }
  | {
      kind: "failed";
      revision: number;
      error: string;
      /** Build attempts, counting the runtime's single repair; absent when unknown. */
      attempts?: number;
    };

export type TurnView = {
  id: string;
  prompt: string;
  startedAt: string;
  status: "running" | "published" | "failed";
  /** The turn's ordered transcript; user_message items are ignored in favour of `prompt`. */
  items: TranscriptItem[];
  outcome?: TurnOutcome;
};

/** The sandbox as it is now. */
export type FileTreeEntry = {
  path: string;
  kind: "file" | "dir";
  /** Change against the live revision. */
  change?: "A" | "M" | "D";
};
export type SandboxFiles = {
  tree: FileTreeEntry[];
  /** `githubUrl` links the file on GitHub only when trusted GitHub data names it. */
  file?: { path: string; text: string; githubUrl?: string };
};

export type FileDiff = { path: string; added: number; removed: number; patch: string };
export type RevisionChanges = {
  revision: number;
  /** The revision this one is compared with; absent for the first. */
  base?: number;
  /** False for a build that failed: its changes were never published. */
  published: boolean;
  files: FileDiff[];
};

/** One line of install and build output; `tone` marks errors and the success line. */
export type BuildLogLine = { text: string; tone?: "error" | "success" };
export type BuildLog = { revision: number; ok: boolean; lines: BuildLogLine[] };

/** Workbench data that the backend may not serve yet. */
export type WorkbenchData<T> = { state: "ready"; data: T } | { state: "unavailable" };

export type WorkbenchTab = "preview" | "files" | "changes" | "logs";
export const workbenchTabs = ["preview", "files", "changes", "logs"] as const;

/** What the whole workspace is showing; the mock's `content` states. */
export type WorkspacePhase = "empty" | "waking" | "working" | "published" | "failed";

export function workspacePhase(project: ProjectView | null, turns: TurnView[]): WorkspacePhase {
  if (!project) return "empty";
  const last = turns.at(-1);
  if (project.status === "working" || last?.status === "running")
    return project.phase === "waking" ? "waking" : "working";
  if (project.status === "failed") return "failed";
  if (project.status === "published") return "published";
  return "empty";
}
