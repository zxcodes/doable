import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";

import { readSession } from "../auth/auth.server";
import type { ProjectView, ThreadSummary } from "../workspace/model";
import { createProject, getProject, listProjects } from "./store.server";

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
    ? { ownerId: session.ownerId, name: session.user.name, enabled: session.enabled }
    : null;
});

export const readWorkspaceProjects = createServerFn().handler(
  async (): Promise<ThreadSummary[]> => {
    const projects = await listProjects(await owner());
    return projects
      .filter(({ id }) => id === process.env.DOABLE_LOCAL_SESSION_ID)
      .map(({ id, title, status, updatedAt }) => ({ id, title, status, updatedAt }));
  },
);

export const createWorkspaceProject = createServerFn({ method: "POST" })
  .validator(z.object({ title: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const ownerId = await owner();
    const projectId = z.uuid().safeParse(process.env.DOABLE_LOCAL_SESSION_ID);
    if (!projectId.success || !process.env.DOABLE_CHAT_URL)
      throw new Response("Local runtime is not configured", { status: 503 });
    const existing = await getProject(ownerId, projectId.data);
    const { id } = existing ?? (await createProject(ownerId, data, projectId.data));
    return { id };
  });

export const readWorkspaceProject = createServerFn()
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }): Promise<ProjectView | null> => {
    const ownerId = await owner();
    if (data.projectId !== process.env.DOABLE_LOCAL_SESSION_ID) return null;
    const project = await getProject(ownerId, data.projectId);
    if (!project) return null;
    const { id, title, repository, status } = project;
    return { id, title, status, repository };
  });
