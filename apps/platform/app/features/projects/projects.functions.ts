import { createClaudeTranscript } from "@doable/agent-drivers/claude-adapter";
import type { TranscriptItem } from "@doable/protocol/transcript";
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { z } from "zod";

import { readSession } from "../auth/auth.server";
import { projectRuntime } from "../turns/runtime.server";
import type {
  BuildLog,
  ProjectView,
  Revision,
  RevisionChanges,
  SandboxFiles,
  ThreadSummary,
  TurnView,
  WorkbenchData,
} from "../workspace/model";
import { createProject, getProject, listProjects, listTurnEvents, listTurns } from "./store.server";

const projectIdInput = z.object({ projectId: z.uuid() });
const revisionInput = projectIdInput.extend({ revision: z.int().positive() });
const filesInput = projectIdInput.extend({ path: z.string().min(1).max(1024).optional() });
const fileList = z.object({
  entries: z.array(z.object({ path: z.string(), kind: z.enum(["file", "directory"]) })).max(200),
});
const fileRead = z.object({ path: z.string(), content: z.string().max(128 * 1024) });
const changes = z.object({
  files: z.array(
    z.object({
      path: z.string(),
      additions: z.int().nonnegative(),
      deletions: z.int().nonnegative(),
      patch: z.string(),
    }),
  ),
});
const log = z.object({
  attempt: z.int(),
  phase: z.enum(["install", "build"]),
  stdout: z.string(),
  stderr: z.string(),
  ok: z.boolean(),
  truncated: z.boolean(),
});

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
    return projects.map(({ id, title, status, updatedAt }) => ({ id, title, status, updatedAt }));
  },
);

export const createWorkspaceProject = createServerFn({ method: "POST" })
  .validator(z.object({ title: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const ownerId = await owner();
    const localId = process.env.DOABLE_LOCAL_SESSION_ID;
    if (localId !== undefined || process.env.DOABLE_LOCAL_RUNTIME_URL !== undefined) {
      const projectId = z.uuid().safeParse(localId);
      if (!projectId.success || !projectRuntime(projectId.data))
        throw new Response("Local runtime is not configured", { status: 503 });
      if (await getProject(ownerId, projectId.data))
        throw new Response("Open the existing local project to continue", { status: 409 });
    }
    const { id } = await createProject(ownerId, data, localId);
    return { id };
  });

export const readWorkspaceProject = createServerFn()
  .validator(projectIdInput)
  .handler(async ({ data }): Promise<ProjectView | null> => {
    const project = await getProject(await owner(), data.projectId);
    if (!project) return null;
    const { id, title, repository, status } = project;
    return { id, title, status, repository };
  });

// The protocol types tool IO as unknown; the decoder emits bounded JSON from stored JSON frames.
export const readWorkspaceTurns = createServerFn({ strict: { output: false } })
  .validator(projectIdInput)
  .handler(async ({ data }): Promise<TurnView[]> => {
    const ownerId = await owner();
    const turns = await listTurns(ownerId, data.projectId);
    const result: TurnView[] = [];
    for (const [index, turn] of turns.entries()) {
      const { id, startedAt, prompt, status } = turn;
      const events = await listTurnEvents(ownerId, data.projectId, id);
      const transcript = createClaudeTranscript({ turnId: id, startedAt });
      const items = new Map<string, TranscriptItem>();
      for (const { event, data: frame } of events) {
        if (event === "claude" && frame.frame !== undefined) {
          for (const item of transcript.ingest(frame.frame)) items.set(item.id, item);
        }
      }
      if (status !== "running") {
        for (const item of transcript.finish()) items.set(item.id, item);
      }
      const view: TurnView = { id, prompt, startedAt, status, items: [...items.values()] };
      if (status === "published") {
        const { gitSha, buildMs } = turn.preview;
        view.outcome = {
          kind: "published",
          revision: index + 1,
          gitSha,
          buildMs,
          githubCommit: turn.githubCommit,
        };
      } else if (status === "failed") {
        const attempts = 1 + events.filter(({ event }) => event === "repairing").length;
        view.outcome = { kind: "failed", revision: index + 1, attempts, error: turn.error };
      }
      result.push(view);
    }
    return result;
  });

export const readWorkspaceRevisions = createServerFn()
  .validator(projectIdInput)
  .handler(async ({ data }): Promise<Revision[]> => {
    const turns = await listTurns(await owner(), data.projectId);
    return turns
      .flatMap((turn, index) => {
        if (turn.status !== "published") return [];
        const { gitSha, url, buildMs } = turn.preview;
        return [
          {
            number: index + 1,
            title: turn.prompt,
            gitSha,
            createdAt: turn.finishedAt,
            previewUrl: url,
            buildMs,
            githubCommit: turn.githubCommit,
          },
        ];
      })
      .sort((a, b) => b.number - a.number);
  });

export const readWorkspaceFiles = createServerFn()
  .validator(filesInput)
  .handler(async ({ data }): Promise<WorkbenchData<SandboxFiles>> => {
    const ownerId = await owner();
    if (!(await getProject(ownerId, data.projectId))) return { state: "unavailable" };
    const invoke = projectRuntime(data.projectId);
    if (!invoke) return { state: "unavailable" };

    async function inspect(op: "list" | "read", path: string) {
      if (!invoke) return null;
      const stream = await invoke(JSON.stringify({ op, path }));
      const reader = stream
        .pipeThrough(new TextDecoderStream())
        .pipeThrough(new EventSourceParserStream({ maxBufferSize: 256 * 1024 }))
        .getReader();
      try {
        const { value } = await reader.read();
        return value?.event === (op === "list" ? "files" : "file") ? value.data : null;
      } finally {
        await reader.cancel();
        reader.releaseLock();
      }
    }
    try {
      const path = data.path ?? "";
      const listOnly = !path || path.endsWith("/");
      const directory = listOnly
        ? path.slice(0, -1)
        : path.slice(0, Math.max(0, path.lastIndexOf("/")));
      const listing = fileList.parse(JSON.parse((await inspect("list", directory)) ?? "null"));
      const tree: SandboxFiles["tree"] = listing.entries.map(({ path: name, kind }) => ({
        path: name,
        kind: kind === "directory" ? "dir" : "file",
      }));
      if (listOnly) return { state: "ready", data: { tree } };
      const file = fileRead.parse(JSON.parse((await inspect("read", path)) ?? "null"));
      return { state: "ready", data: { tree, file: { path: file.path, text: file.content } } };
    } catch {
      return { state: "unavailable" };
    }
  });

export const readWorkspaceChanges = createServerFn()
  .validator(revisionInput)
  .handler(async ({ data }): Promise<WorkbenchData<RevisionChanges>> => {
    const ownerId = await owner();
    const turn = (await listTurns(ownerId, data.projectId))[data.revision - 1];
    if (!turn || turn.status === "running") return { state: "unavailable" };
    const changeFrame = (await listTurnEvents(ownerId, data.projectId, turn.id)).find(
      ({ event }) => event === "changes",
    );
    const parsed = changes.safeParse(changeFrame?.data);
    if (!parsed.success) return { state: "unavailable" };
    return {
      state: "ready",
      data: {
        revision: data.revision,
        published: turn.status === "published",
        files: parsed.data.files.map(({ path, additions, deletions, patch }) => ({
          path,
          added: additions,
          removed: deletions,
          patch,
        })),
      },
    };
  });

export const readWorkspaceLogs = createServerFn()
  .validator(revisionInput)
  .handler(async ({ data }): Promise<WorkbenchData<BuildLog>> => {
    const ownerId = await owner();
    const turn = (await listTurns(ownerId, data.projectId))[data.revision - 1];
    if (!turn) return { state: "unavailable" };
    const lines: BuildLog["lines"] = [];
    for (const event of await listTurnEvents(ownerId, data.projectId, turn.id)) {
      if (event.event !== "build-output") continue;
      const parsed = log.safeParse(event.data);
      if (!parsed.success) continue;
      const { attempt, phase, stdout, stderr, ok, truncated } = parsed.data;
      lines.push({
        text: `Attempt ${attempt}: ${phase}${truncated ? " (output truncated)" : ""}`,
        tone: ok ? "success" : "error",
      });
      if (stdout) lines.push({ text: stdout });
      if (stderr) lines.push({ text: stderr, tone: "error" });
    }
    if (!lines.length) return { state: "unavailable" };
    return {
      state: "ready",
      data: { revision: data.revision, ok: turn.status === "published", lines },
    };
  });
