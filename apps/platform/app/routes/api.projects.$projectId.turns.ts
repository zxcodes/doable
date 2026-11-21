import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { readSession } from "../features/auth/auth.server";
import { createPublicRepository, publishExportedTurn } from "../features/github/publish.server";
import { relayTurn } from "../features/projects/relay.server";
import { getProject, setProjectRepository, startTurn } from "../features/projects/store.server";
import { projectRuntime } from "../features/turns/runtime.server";

const projectIdSchema = z.uuid();
const promptSchema = z.strictObject({ prompt: z.string().trim().min(1).max(16_000) });
const configuredOriginSchema = z.url({ protocol: /^https?$/ });

export const Route = createFileRoute("/api/projects/$projectId/turns")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        if (process.env.DOABLE_CHAT_URL) return new Response(null, { status: 410 });
        const base = configuredOriginSchema.safeParse(process.env.BETTER_AUTH_URL);
        if (!base.success) return new Response("Builds are unavailable", { status: 503 });
        const origin = new URL(base.data).origin;
        if (request.headers.get("origin") !== origin)
          return new Response("Forbidden", { status: 403 });

        const session = await readSession(request.headers);
        if (!session) return new Response("Sign in to continue", { status: 401 });
        // The current edited-code runtime is operator-only until build isolation is proven.
        if (!session.enabled) return new Response("Forbidden", { status: 403 });

        const projectId = projectIdSchema.safeParse(params.projectId);
        if (!projectId.success) return new Response("Project not found", { status: 404 });
        if (
          request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !==
          "application/json"
        ) {
          return new Response("Expected application/json", { status: 415 });
        }
        const parsed = promptSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return new Response("Describe a change", { status: 400 });
        const payload = JSON.stringify(parsed.data);
        if (Buffer.byteLength(payload) > 16_000)
          return new Response("Prompt is too long", { status: 400 });

        const project = await getProject(session.ownerId, projectId.data);
        if (!project) return new Response("Project not found", { status: 404 });
        const openRuntime = projectRuntime(project.id);
        if (!openRuntime)
          return new Response("Builds are unavailable for this project", { status: 503 });
        const turn = await startTurn(session.ownerId, project.id, {
          id: crypto.randomUUID(),
          prompt: parsed.data.prompt,
        });
        if (!turn) return new Response("A turn is already running", { status: 409 });

        return relayTurn({
          turn,
          appOrigin: origin,
          openRuntime: () => openRuntime(payload),
          onPublished: async ({ exportKey, gitTreeSha, revisionId, gitSha }) => {
            if (!process.env.DOABLE_EXPORT_BUCKET || !exportKey || !gitTreeSha) return;
            const current = await getProject(project.ownerId, project.id);
            if (!current) throw new Error("Project is no longer available");
            let repository = current.repository;
            if (!repository) {
              repository = await createPublicRepository(request.headers, {
                projectId: current.id,
                title: current.title,
              });
              if (!(await setProjectRepository(current.ownerId, current.id, repository)))
                throw new Error("Could not save the GitHub repository");
            }
            return publishExportedTurn(request.headers, {
              project: { id: current.id, ownerId: current.ownerId, repository },
              turnId: turn.id,
              revision: { exportKey, gitTreeSha, revisionId, gitSha },
            });
          },
        });
      },
    },
  },
});
