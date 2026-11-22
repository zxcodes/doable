import { z } from "zod";

import { codexOwnerFor, reviewerForOwner } from "../auth/reviewers.server";
import { supplyAgentAccess } from "./agent-access.server";
import { ClaudeRejectionSchema, markClaudeRejected } from "./claude-connection.server";
import { markCodexRejected, readCodexAccess } from "./codex-connection.server";
import { findDockerSandbox } from "./sandbox-docker.server";
import {
  findFargateSandbox,
  noteSandboxAnswered,
  runningFargateSandboxes,
} from "./sandbox-fargate.server";
import {
  cachedProjectSandbox,
  forgetProjectSandbox,
  rememberProjectSandbox,
  resolveProjectSandbox,
  sandboxStarting,
  type Sandbox,
} from "./sandbox.server";
import { ThreadStatusSchema, writeProjectStatus } from "./store.server";

const sandboxStatus = z.object({
  status: ThreadStatusSchema,
  limit: z.object({ until: z.iso.datetime(), resumeAtReset: z.literal(false) }).nullish(),
  repository: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/u)
    .nullable(),
  head: z
    .string()
    .regex(/^[a-f0-9]{40}$/u)
    .nullable(),
  // Claude refused the owner's token on a turn (older runtimes omit it).
  claudeRejected: ClaudeRejectionSchema.nullish(),
  // ChatGPT refused the access token on a Codex turn: the same digest and time.
  codexRejected: ClaudeRejectionSchema.nullish(),
});

/**
 * Every running sandbox from one listing, for reading many projects' status at once (the sidebar
 * poll): on Fargate a map by project, or `unknown` when ECS did not answer (that poll shows each
 * saved status rather than looking every project up); null for the local Docker driver, which
 * looks each one up.
 */
type RunningSandboxes = Map<string, Sandbox> | "unknown" | null;

export async function listRunningSandboxes(): Promise<RunningSandboxes> {
  if (process.env.DOABLE_SANDBOX_DRIVER !== "fargate") return null;
  return runningFargateSandboxes().catch((error) => {
    console.error("Could not list running sandboxes", error);
    return "unknown" as const;
  });
}

async function lookupSandbox(
  project: StatusProject,
  running: Map<string, Sandbox> | null,
): Promise<Sandbox | null> {
  const projectId = project.id;
  const cached = cachedProjectSandbox(projectId);
  // Locally a status read starts the owner's container; a reviewer's is only read, so their
  // sidebar never starts more apps than their limit allows.
  if (process.env.DOABLE_SANDBOX_DRIVER !== "fargate")
    return reviewerForOwner(project.ownerId)
      ? (cached ?? findDockerSandbox(projectId))
      : resolveProjectSandbox(projectId, project.ownerId);
  if (cached) return cached;
  // Reading status never starts a thread task.
  const sandbox = running ? (running.get(projectId) ?? null) : await findFargateSandbox(projectId);
  // Reviewer launchers validate credential provenance before caching a relay endpoint.
  if (sandbox && !reviewerForOwner(project.ownerId)) rememberProjectSandbox(projectId, sandbox);
  return sandbox;
}

/**
 * The status a running sandbox reports, with the sandbox it came from; null when none is running,
 * "unreachable" when one is but did not answer.
 */
async function readSandboxStatus(project: StatusProject, running: RunningSandboxes) {
  const projectId = project.id;
  try {
    if (running === "unknown") return "unreachable";
    const sandbox = await lookupSandbox(project, running);
    if (!sandbox) return null;
    const { runtime, authority } = sandbox;
    const response = await fetch(new URL("/status", runtime), {
      headers: { authorization: `Bearer ${authority}` },
      signal: AbortSignal.timeout(2500),
      redirect: "error",
    }).catch(() => null);
    if (!response) {
      forgetProjectSandbox(projectId);
      return "unreachable";
    }
    if (!response.ok) {
      await response.body?.cancel();
      return "unreachable";
    }
    const status = sandboxStatus.parse(await response.json());
    // An answering runtime is alive, whatever admission's earlier reads saw.
    noteSandboxAnswered(sandbox);
    return { reported: status, target: sandbox };
  } catch {
    return "unreachable";
  }
}

type StatusProject = {
  ownerId: string;
  id: string;
  lastStatus?: z.infer<typeof ThreadStatusSchema>;
};

/**
 * The status the sidebar and the thread tab both show. A running sandbox reports its own
 * status, which is saved on the project; otherwise the thread shows the last status saved.
 * `running` is a `listRunningSandboxes()` result shared across a list of projects.
 */
export async function readThreadStatus(project: StatusProject, running: RunningSandboxes = null) {
  if (sandboxStarting(project.id)) return { status: "starting" as const, sandbox: null };
  const read = await readSandboxStatus(project, running);
  if (read === "unreachable") return { status: project.lastStatus ?? "ready", sandbox: null };
  if (read) {
    const sandbox = read.reported;
    // The thread re-reads its status when a turn ends, so a refused token shows in Connections.
    if (sandbox.claudeRejected && !reviewerForOwner(project.ownerId))
      await markClaudeRejected(project.ownerId, sandbox.claudeRejected).catch((error) =>
        console.error("Could not mark the Claude token rejected", project.id, error),
      );
    // A Codex prompt queued behind the refused turn waits for access: hand it the refreshed
    // token (or nothing, when the refresh is refused and the owner must reconnect).
    const codexOwner = codexOwnerFor(project.ownerId);
    if (sandbox.codexRejected && codexOwner) {
      const marked = await markCodexRejected(codexOwner, sandbox.codexRejected).catch((error) => {
        console.error("Could not mark the ChatGPT token rejected", project.id, error);
        return false;
      });
      if (marked)
        void supplyAgentAccess(
          () => readCodexAccess(codexOwner),
          "/codex-auth",
          read.target.runtime,
          { authorization: `Bearer ${read.target.authority}`, "content-type": "application/json" },
        );
    }
    if (sandbox.status !== project.lastStatus)
      await writeProjectStatus(project.ownerId, project.id, sandbox.status).catch((error) =>
        console.error("Could not save thread status", project.id, error),
      );
    return { status: sandbox.status, sandbox };
  }
  // A sandbox only idles out between turns, so a saved "working" means it stopped mid-turn;
  // the runtime records that turn as failed when it next starts. Rows saved before lastStatus
  // existed were created by their first message.
  const status = project.lastStatus === "working" ? "failed" : (project.lastStatus ?? "ready");
  return { status, sandbox: null };
}
