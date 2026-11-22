import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { readSession } from "../features/auth/auth.server";
import {
  admitSandbox,
  ReviewerLimitError,
  reviewerLimitResponse,
} from "../features/projects/reviewer-limits.server";
import {
  archivedProjectResponse,
  forgetProjectSandbox,
  resolveProjectSandbox,
} from "../features/projects/sandbox.server";
import { getProject } from "../features/projects/store.server";

const requestQuery = z.discriminatedUnion("view", [
  z.strictObject({ view: z.literal("file"), path: z.string().min(1).max(1024) }),
  z.strictObject({ view: z.enum(["files", "changes", "preview", "terminal"]) }),
]);

async function relay(request: Request, projectId: string) {
  const origin = URL.parse(process.env.BETTER_AUTH_URL ?? "");
  if (!origin) return new Response("Local sandbox is unavailable", { status: 503 });
  const caller = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if ((caller && caller !== origin.origin) || (site && site !== "same-origin" && site !== "none"))
    return new Response("Forbidden", { status: 403 });
  const session = await readSession(request.headers);
  if (!session) return new Response("Sign in to continue", { status: 401 });
  if (!session.enabled) return new Response("Forbidden", { status: 403 });
  if (!z.uuid().safeParse(projectId).success)
    return new Response("Project not found", { status: 404 });
  const project = await getProject(session.ownerId, projectId);
  if (!project || (!project.localChat && project.id !== process.env.DOABLE_LOCAL_SESSION_ID))
    return new Response("Project not found", { status: 404 });
  const archived = archivedProjectResponse(project, request.method);
  if (archived) return archived;
  if (session.reviewer && project.agent === "codex")
    return new Response("Reviewer Codex access isn't configured", { status: 403 });

  const query = requestQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return new Response("Invalid workbench request", { status: 400 });
  const { view } = query.data;
  const sandbox = await admitSandbox(session.ownerId, project, () =>
    resolveProjectSandbox(projectId, session.ownerId),
  ).catch((error: Error) => (error instanceof ReviewerLimitError ? error : null));
  if (sandbox instanceof ReviewerLimitError) return reviewerLimitResponse(sandbox);
  if (!sandbox) return new Response("Local sandbox is unavailable", { status: 503 });
  const { runtime, authority, previewOrigin } = sandbox;
  // A real origin is needed for Vite modules and HMR; never share the app's cookie host.
  if (view === "preview" && new URL(previewOrigin).hostname === origin.hostname)
    return new Response("Local preview is unavailable", { status: 503 });

  const upstream = new URL(view === "file" ? "/files" : `/${view}`, runtime);
  if (view === "files") upstream.searchParams.set("tree", "");
  if (query.data.view === "file") {
    upstream.searchParams.set("read", "");
    upstream.searchParams.set("path", query.data.path);
  }
  const headers = {
    "content-type": "application/json",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };
  try {
    const response = await fetch(upstream, {
      headers: { authorization: `Bearer ${authority}` },
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
      redirect: "error",
    });
    if (view === "preview" && response.ok) {
      const { running } = z.object({ running: z.boolean() }).parse(await response.json());
      return Response.json({ url: running ? previewOrigin : null }, { headers });
    }
    return new Response(response.body, { status: response.status, headers });
  } catch {
    if (!request.signal.aborted) forgetProjectSandbox(projectId);
    return new Response("Could not reach the local sandbox", { status: 502 });
  }
}

export const Route = createFileRoute("/api/projects/$projectId/workbench")({
  server: { handlers: { GET: ({ request, params }) => relay(request, params.projectId) } },
});
