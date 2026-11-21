import { z } from "zod";

import { findFargateSandbox } from "./sandbox-fargate.server";
import {
  cachedProjectSandbox,
  forgetProjectSandbox,
  rememberProjectSandbox,
  resolveProjectSandbox,
  sandboxStarting,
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
});

async function lookupSandbox(projectId: string) {
  if (process.env.DOABLE_SANDBOX_DRIVER !== "fargate") return resolveProjectSandbox(projectId);
  const cached = cachedProjectSandbox(projectId);
  if (cached) return cached;
  // Reading status never starts a thread task.
  const sandbox = await findFargateSandbox(projectId);
  if (sandbox) rememberProjectSandbox(projectId, sandbox);
  return sandbox;
}

/** Null when no sandbox is running; "unreachable" when one is but did not answer. */
async function readSandboxStatus(projectId: string) {
  try {
    const sandbox = await lookupSandbox(projectId);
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
    return sandboxStatus.parse(await response.json());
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
 */
export async function readThreadStatus(project: StatusProject) {
  if (sandboxStarting(project.id)) return { status: "starting" as const, sandbox: null };
  const sandbox = await readSandboxStatus(project.id);
  if (sandbox === "unreachable") return { status: project.lastStatus ?? "ready", sandbox: null };
  if (sandbox) {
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
