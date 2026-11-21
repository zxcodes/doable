import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";

import { readGitHubToken, readSession } from "../auth/auth.server";
import { verifyGitHubRepository } from "../github/repository.server";
import type { ProjectView, ThreadSummary } from "../workspace/model";
import { codexConnected } from "./codex-connection.server";
import { resolveProjectSandbox } from "./sandbox.server";
import { readSandboxStatus } from "./status.server";
import { createProject, getProject, listProjects, ThreadAgentSchema } from "./store.server";

async function sessionForRequest() {
  setResponseHeader("Cache-Control", "private, no-store");
  return readSession(getRequest().headers);
}

async function owner() {
  const session = await sessionForRequest();
  if (!session) throw new Response("Sign in to continue", { status: 401 });
  if (!session.enabled) throw new Response("Account not enabled", { status: 403 });
  return session.ownerId;
}

export const readWorkspaceSession = createServerFn().handler(async () => {
  const session = await sessionForRequest();
  return session
    ? {
        ownerId: session.ownerId,
        name: session.user.name,
        image: session.user.image ?? null,
        enabled: session.enabled,
      }
    : null;
});

export const readWorkspaceProjects = createServerFn().handler(
  async (): Promise<ThreadSummary[]> => {
    const projects = await listProjects(await owner());
    return Promise.all(
      projects.map(async ({ id, title, updatedAt }) => ({
        id,
        title,
        updatedAt,
        status: (await readSandboxStatus(id))?.status ?? "not-started",
      })),
    );
  },
);

export const createWorkspaceProject = createServerFn({ method: "POST" })
  .validator(
    z.object({ title: z.string().trim().min(1).max(200), agent: ThreadAgentSchema.optional() }),
  )
  .handler(async ({ data }): Promise<{ id: string } | { error: string }> => {
    const ownerId = await owner();
    if (data.agent === "codex" && !(await codexConnected(ownerId)))
      return { error: "Connect ChatGPT before starting a Codex thread." };
    const projectId = crypto.randomUUID();
    try {
      await resolveProjectSandbox(projectId);
    } catch {
      return {
        error: "Could not start a local sandbox. Check that Docker is running and try again.",
      };
    }
    const { id } = await createProject(ownerId, data, projectId);
    return { id };
  });

export const readWorkspaceProject = createServerFn()
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }): Promise<ProjectView | null> => {
    const ownerId = await owner();
    const project = await getProject(ownerId, data.projectId);
    if (!project || (!project.localChat && project.id !== process.env.DOABLE_LOCAL_SESSION_ID))
      return null;
    const { id, title } = project;
    const sandbox = await readSandboxStatus(id);
    const status = sandbox?.status ?? "not-started";
    const verified =
      sandbox?.repository && sandbox.head
        ? await verifyGitHubRepository(
            ownerId,
            sandbox.repository,
            sandbox.head,
            await readGitHubToken(getRequest().headers),
          )
        : null;
    return { id, title, agent: project.agent, status, limit: sandbox?.limit ?? null, ...verified };
  });
