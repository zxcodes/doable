import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";

import { readGitHubToken, readSession } from "../auth/auth.server";
import { verifyGitHubRepository } from "../github/repository.server";
import type { ProjectRace, ProjectView, RaceView, ThreadSummary } from "../workspace/model";
import { codexConnected } from "./codex-connection.server";
import { holdOpeningSandbox } from "./sandbox-fargate.server";
import { resolveProjectSandbox, retireProjectSandbox } from "./sandbox.server";
import { listRunningSandboxes, readThreadStatus } from "./status.server";
import {
  createProject,
  createRace,
  getProject,
  listProjects,
  listRace,
  settleRace,
  ThreadAgentSchema,
  type Project,
} from "./store.server";
import { claimWarmProject } from "./warm.server";

async function sessionForRequest() {
  setResponseHeader("Cache-Control", "private, no-store");
  return readSession(getRequest().headers);
}

const codexRequired = "Connect ChatGPT before starting a Codex app.";

function projectRace(project: Project): ProjectRace | undefined {
  return project.raceId && project.raceSide
    ? { id: project.raceId, side: project.raceSide }
    : undefined;
}

/** Start a new project's sandbox, held from retirement until its opening message arrives. */
function startSandbox(id: string) {
  holdOpeningSandbox(id);
  void resolveProjectSandbox(id).catch((error) =>
    console.error("Sandbox startup failed", id, error),
  );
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
        email: session.user.email ?? null,
        image: session.user.image ?? null,
        enabled: session.enabled,
      }
    : null;
});

export const readWorkspaceProjects = createServerFn().handler(
  async (): Promise<ThreadSummary[]> => {
    const projects = await listProjects(await owner());
    // One ECS listing for every project, however many are stopped.
    const running = projects.length ? await listRunningSandboxes() : null;
    return Promise.all(
      projects.map(async (project) => ({
        id: project.id,
        title: project.title,
        updatedAt: project.updatedAt,
        agent: project.agent,
        status: (await readThreadStatus(project, running)).status,
        race: projectRace(project),
      })),
    );
  },
);

export const createWorkspaceProject = createServerFn({ method: "POST" })
  .validator(
    z.object({
      title: z.string().trim().min(1).max(200),
      agent: ThreadAgentSchema.optional(),
      warmId: z.uuid().optional(),
    }),
  )
  .handler(async ({ data }): Promise<{ id: string } | { error: string }> => {
    const ownerId = await owner();
    if (data.agent === "codex" && !(await codexConnected(ownerId))) return { error: codexRequired };
    // A warm id becomes the project id only when this owner reserved it on the new-thread page.
    const { id } = await createProject(
      ownerId,
      { title: data.title, agent: data.agent },
      claimWarmProject(ownerId, data.warmId) ?? crypto.randomUUID(),
    );
    startSandbox(id);
    return { id };
  });

/**
 * Claude and Codex, side by side: one call creates both apps for the owner with the same title
 * and race. A warm id becomes Claude's project, as on a single send; Codex starts cold.
 */
export const createWorkspaceRace = createServerFn({ method: "POST" })
  .validator(
    z.object({
      title: z.string().trim().min(1).max(200),
      warmId: z.uuid().optional(),
    }),
  )
  .handler(async ({ data }): Promise<RaceView | { error: string }> => {
    const ownerId = await owner();
    if (!(await codexConnected(ownerId))) return { error: codexRequired };
    const ids = {
      raceId: crypto.randomUUID(),
      claude: claimWarmProject(ownerId, data.warmId) ?? crypto.randomUUID(),
      codex: crypto.randomUUID(),
    };
    await createRace(ownerId, { title: data.title }, ids);
    startSandbox(ids.claude);
    startSandbox(ids.codex);
    return { id: ids.raceId, title: data.title, claude: ids.claude, codex: ids.codex };
  });

export const readWorkspaceRace = createServerFn()
  .validator(z.object({ raceId: z.uuid() }))
  .handler(async ({ data }): Promise<RaceView | null> => {
    const race = await listRace(await owner(), data.raceId);
    return race
      ? { id: data.raceId, title: race.claude.title, claude: race.claude.id, codex: race.codex.id }
      : null;
  });

/**
 * Ends a race: `keep` names the side that continues as a normal app (the other is archived and
 * its sandbox retired, best effort, to free its slot), or `both` keeps both as normal apps.
 */
export const settleWorkspaceRace = createServerFn({ method: "POST" })
  .validator(z.object({ raceId: z.uuid(), keep: z.union([z.uuid(), z.literal("both")]) }))
  .handler(async ({ data }): Promise<{ kept: string[] } | { error: string }> => {
    const settled = await settleRace(await owner(), data.raceId, data.keep);
    if (!settled) return { error: "This race has already ended." };
    const { race } = settled;
    if (settled.archived) {
      const { id } = settled.archived;
      void retireProjectSandbox(id).catch((error) =>
        console.error("Could not retire the archived sandbox", id, error),
      );
    }
    const kept = data.keep === "both" ? [race.claude.id, race.codex.id] : [data.keep];
    return { kept };
  });

export const readWorkspaceProject = createServerFn()
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }): Promise<ProjectView | null> => {
    const ownerId = await owner();
    const project = await getProject(ownerId, data.projectId);
    // An archived race side is gone: reading it must not start or look up its sandbox.
    if (
      !project ||
      project.archived ||
      (!project.localChat && project.id !== process.env.DOABLE_LOCAL_SESSION_ID)
    )
      return null;
    const { id, title } = project;
    const { status, sandbox } = await readThreadStatus(project);
    const verified =
      sandbox?.repository && sandbox.head
        ? await verifyGitHubRepository(
            ownerId,
            sandbox.repository,
            sandbox.head,
            await readGitHubToken(getRequest().headers),
          )
        : null;
    return {
      id,
      title,
      agent: project.agent,
      status,
      race: projectRace(project),
      limit: sandbox?.limit ?? null,
      ...verified,
    };
  });
