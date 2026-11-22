import { ComposerUploadAttachmentSchema } from "@doable/protocol/composer-attachment";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { readGitHubToken, readSession } from "../features/auth/auth.server";
import { codexOwnerFor, ReviewerClaudeError } from "../features/auth/reviewers.server";
import { supplyAgentAccess } from "../features/projects/agent-access.server";
import {
  ClaudeRejectedError,
  readClaudeAccess,
  readClaudeToken,
} from "../features/projects/claude-connection.server";
import { CodexReconnectError, readCodexAccess } from "../features/projects/codex-connection.server";
import { resolveModelChoice } from "../features/projects/models.server";
import {
  admitSandbox,
  ReviewerLimitError,
  reviewerLimitResponse,
  reviewerTurnsLeft,
  spendReviewerTurn,
} from "../features/projects/reviewer-limits.server";
import {
  releaseOpeningSandbox,
  SandboxCapacityError,
} from "../features/projects/sandbox-fargate.server";
import {
  archivedProjectResponse,
  forgetProjectSandbox,
  readinessResponse,
  resolveProjectSandbox,
  clearSandboxBusy,
  sandboxBusyResponse,
  sandboxPhase,
  takeSandboxBusy,
} from "../features/projects/sandbox.server";
import { getProject } from "../features/projects/store.server";
import { ComposerUploadError, stageUploads } from "../features/projects/uploads.server";

const action = z.union([
  z
    .strictObject({
      action: z.enum(["send", "edit"]),
      prompt: z.string().trim().max(16_000),
      model: z.string().min(1).max(256).optional(),
      effort: z.string().min(1).max(100).optional(),
      attachments: z.array(ComposerUploadAttachmentSchema).max(20).optional(),
    })
    .refine((input) => input.prompt.length || input.attachments?.length),
  z.strictObject({ action: z.enum(["stop", "remove"]) }),
]);

async function relay(request: Request, projectId: string) {
  const origin = URL.parse(process.env.BETTER_AUTH_URL ?? "");
  if (!origin) return new Response("Local chat is unavailable", { status: 503 });
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none")
    return new Response("Forbidden", { status: 403 });
  if (request.method === "POST" && request.headers.get("origin") !== origin.origin)
    return new Response("Forbidden", { status: 403 });
  const session = await readSession(request.headers);
  if (!session) return new Response("Sign in to continue", { status: 401 });
  if (!session.enabled) return new Response("Forbidden", { status: 403 });
  if (!z.uuid().safeParse(projectId).success)
    return new Response("Project not found", { status: 404 });
  const project = await getProject(session.ownerId, projectId);
  if (!project || (!project.localChat && projectId !== process.env.DOABLE_LOCAL_SESSION_ID))
    return new Response("Project not found", { status: 404 });
  const archived = archivedProjectResponse(project, request.method);
  if (archived) return archived;
  const codexOwner = codexOwnerFor(session.ownerId);
  if (project.agent === "codex" && codexOwner === null)
    return new Response("Reviewer Codex access isn't configured", { status: 403 });
  // Starting this app's sandbox may first need room among a reviewer's other apps.
  const sandboxFor = () =>
    admitSandbox(session.ownerId, project, () => resolveProjectSandbox(projectId, session.ownerId));
  const codexAccess = () => (codexOwner ? readCodexAccess(codexOwner) : Promise.resolve(null));

  const query = new URL(request.url).searchParams;
  try {
    if (request.method === "HEAD") {
      // A start that failed after an earlier probe answered 202 is reported here for a few
      // seconds; the owner's explicit Retry (`x-doable-retry: 1`) starts again instead.
      if (request.headers.get("x-doable-retry") === "1") clearSandboxBusy(projectId);
      else if (takeSandboxBusy(projectId)) return sandboxBusyResponse();
      const check = await Promise.race([
        sandboxFor().then(() => 204 as const),
        new Promise<202>((resolve) => setTimeout(resolve, 1500, 202)),
      ]);
      return readinessResponse(check, sandboxPhase(projectId));
    }
    if (request.method === "GET") {
      const after = query.get("after") ?? "0";
      if (!/^\d{1,15}$/u.test(after)) return new Response(null, { status: 400 });
      const { runtime, authority } = await sandboxFor();
      const headers = { authorization: `Bearer ${authority}`, "content-type": "application/json" };
      // Agent access lives only in the sandbox's memory; hand it over so a Codex prompt queued
      // before a restart is sent and Claude turns use the owner's token. Best effort: a send
      // supplies it again.
      if (project.agent === "codex")
        void supplyAgentAccess(codexAccess, "/codex-auth", runtime, headers);
      // The owner's Claude token, null for Doable's server token, or `rejected` so the sandbox
      // holds Claude prompts until the owner reconnects.
      else
        void supplyAgentAccess(
          () =>
            session.reviewer ? Promise.resolve({ token: null }) : readClaudeAccess(session.ownerId),
          "/claude-auth",
          runtime,
          headers,
        );
      const response = await fetch(new URL(`/events?after=${after}`, runtime), {
        headers,
        // Reconnects recheck the session. Bound long windows to an hour, well inside Node's timer range.
        signal: session.reviewer
          ? AbortSignal.any([
              request.signal,
              AbortSignal.timeout(
                Math.max(0, Math.min(3_600_000, Date.parse(session.reviewer.until) - Date.now())),
              ),
            ])
          : request.signal,
        redirect: "error",
      });
      return new Response(response.body, {
        status: response.status,
        headers: { "content-type": "text/event-stream", "cache-control": "no-store, no-transform" },
      });
    }
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
      return new Response(null, { status: 415 });
    const input = action.safeParse(await request.json().catch(() => null));
    if (!input.success) return new Response("Invalid chat action", { status: 400 });
    // Resolved once here: a Codex send without a model runs the catalog's default. A catalog
    // failure is not a sandbox failure, so it never reaches the sandbox handling below.
    let choice: Awaited<ReturnType<typeof resolveModelChoice>> = {};
    if ("prompt" in input.data) {
      try {
        choice = await resolveModelChoice(input.data.model, input.data.effort, project.agent);
      } catch (error) {
        console.error("Could not load the model catalog", projectId, error);
        return Response.json(
          { error: "Could not load the models. Try again." },
          { status: 503, headers: { "cache-control": "no-store" } },
        );
      }
    }
    if (choice === null)
      return new Response("Choose a model and effort this agent offers", { status: 400 });
    // A reviewer out of turns is told before their sandbox is started or touched.
    if (input.data.action === "send" && (await reviewerTurnsLeft(session.ownerId))?.left === 0)
      return reviewerLimitResponse(new ReviewerLimitError("turns"));
    if (Buffer.byteLength(JSON.stringify(input.data)) > 24 * 1024)
      return new Response("Message is too long", { status: 400 });
    // Read Codex access before touching the sandbox: a sign-in problem is not a sandbox failure.
    let codex: Awaited<ReturnType<typeof readCodexAccess>> | undefined;
    if (project.agent === "codex" && "prompt" in input.data) {
      try {
        codex = await codexAccess();
      } catch (error) {
        if (error instanceof CodexReconnectError)
          return new Response(error.message, { status: 409 });
        console.error("Could not refresh ChatGPT access", projectId, error);
        return Response.json(
          { error: "Could not refresh your ChatGPT sign-in. Try again." },
          { status: 503, headers: { "cache-control": "no-store" } },
        );
      }
      if (codex === null) return new Response("Connect ChatGPT to use Codex", { status: 409 });
    }
    // The owner's Claude token, or null for Doable's server token. A refused token waits for a
    // new one in Connections rather than falling back.
    let claude: Awaited<ReturnType<typeof readClaudeToken>> | undefined;
    if (project.agent === "claude" && "prompt" in input.data) {
      try {
        claude = session.reviewer ? null : await readClaudeToken(session.ownerId);
      } catch (error) {
        if (error instanceof ClaudeRejectedError)
          return new Response(error.message, { status: 409 });
        console.error("Could not read the Claude connection", projectId);
        return Response.json(
          { error: "Could not read your Claude connection. Try again." },
          { status: 503, headers: { "cache-control": "no-store" } },
        );
      }
    }
    const { runtime, authority } = await sandboxFor();
    const headers = { authorization: `Bearer ${authority}`, "content-type": "application/json" };
    // Reviewers never get a GitHub token in their sandbox, so they cannot ship.
    if (input.data.action === "send" && !session.reviewer) {
      const token = await readGitHubToken(request.headers);
      if (token) {
        const provisioned = await fetch(new URL("/github", runtime), {
          method: "POST",
          headers,
          body: JSON.stringify({ token }),
          redirect: "error",
          signal: AbortSignal.timeout(5000),
        });
        await provisioned.body?.cancel();
        if (provisioned.status !== 204)
          return new Response("Could not connect GitHub to the sandbox", { status: 502 });
      }
    }
    const attachments = "attachments" in input.data ? input.data.attachments : undefined;
    const attachmentText = attachments?.length
      ? await stageUploads(session.ownerId, attachments, runtime, authority)
      : undefined;
    // Each send starts (or queues) one turn; an edit replaces the queued prompt.
    const refund =
      input.data.action === "send" ? await spendReviewerTurn(session.ownerId) : undefined;
    const response = await fetch(new URL("/messages", runtime), {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...input.data,
        ...choice,
        attachmentText,
        agent: project.agent,
        codex,
        claude,
      }),
      redirect: "error",
    });
    await response.body?.cancel();
    // These are explicit runtime refusals. A lost response or an internal failure is ambiguous:
    // the sandbox may already have accepted the turn, so retain the charge.
    if (response.status === 400 || response.status === 409) await refund?.();
    if (response.status === 204 && input.data.action === "send") releaseOpeningSandbox(projectId);
    return new Response(null, { status: response.status });
  } catch (error) {
    if (error instanceof ReviewerClaudeError)
      return new Response(error.message, { status: 503, headers: { "cache-control": "no-store" } });
    if (error instanceof ReviewerLimitError) return reviewerLimitResponse(error);
    if (error instanceof ComposerUploadError)
      return Response.json({ error: error.message }, { status: error.status });
    // Every slot holds another app's turn: answer at once so the browser stops waiting.
    if (error instanceof SandboxCapacityError) {
      takeSandboxBusy(projectId);
      return sandboxBusyResponse();
    }
    if (!request.signal.aborted) forgetProjectSandbox(projectId);
    console.error("Sandbox request failed", projectId, error);
    return new Response("Could not reach the sandbox", { status: 502 });
  }
}

export const Route = createFileRoute("/api/projects/$projectId/chat")({
  server: {
    handlers: {
      HEAD: ({ request, params }) => relay(request, params.projectId),
      GET: ({ request, params }) => relay(request, params.projectId),
      POST: ({ request, params }) => relay(request, params.projectId),
    },
  },
});
