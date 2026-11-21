import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { readSession } from "../features/auth/auth.server";
import { getProject } from "../features/projects/store.server";

const action = z.union([
  z.strictObject({
    action: z.enum(["send", "edit"]),
    prompt: z.string().trim().min(1).max(16_000),
  }),
  z.strictObject({ action: z.enum(["stop", "remove"]) }),
]);

async function relay(request: Request, projectId: string) {
  const runtime = URL.parse(process.env.DOABLE_CHAT_URL ?? "");
  const origin = URL.parse(process.env.BETTER_AUTH_URL ?? "");
  const authority = process.env.DOABLE_CHAT_AUTHORITY;
  if (
    !runtime ||
    !/^http:\/\/127\.0\.0\.1:[1-9]\d*\/$/u.test(runtime.href) ||
    !origin ||
    !authority
  )
    return new Response("Local chat is unavailable", { status: 503 });
  if (request.method === "POST" && request.headers.get("origin") !== origin.origin)
    return new Response("Forbidden", { status: 403 });
  const session = await readSession(request.headers);
  if (!session) return new Response("Sign in to continue", { status: 401 });
  if (!session.enabled) return new Response("Forbidden", { status: 403 });
  if (
    projectId !== process.env.DOABLE_LOCAL_SESSION_ID ||
    !z.uuid().safeParse(projectId).success ||
    !(await getProject(session.ownerId, projectId))
  )
    return new Response("Project not found", { status: 404 });

  const query = new URL(request.url).searchParams;
  const headers = { authorization: `Bearer ${authority}`, "content-type": "application/json" };
  try {
    if (request.method === "GET") {
      const after = query.get("after") ?? "0";
      if (!/^\d{1,15}$/u.test(after)) return new Response(null, { status: 400 });
      const response = await fetch(new URL(`/events?after=${after}`, runtime), {
        headers,
        signal: request.signal,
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
    const body = JSON.stringify(input.data);
    if (Buffer.byteLength(body) > 16_384)
      return new Response("Message is too long", { status: 400 });
    const response = await fetch(new URL("/messages", runtime), {
      method: "POST",
      headers,
      body,
      redirect: "error",
    });
    await response.body?.cancel();
    return new Response(null, { status: response.status });
  } catch {
    return new Response("Could not reach the local sandbox", { status: 502 });
  }
}

export const Route = createFileRoute("/api/projects/$projectId/chat")({
  server: {
    handlers: {
      GET: ({ request, params }) => relay(request, params.projectId),
      POST: ({ request, params }) => relay(request, params.projectId),
    },
  },
});
