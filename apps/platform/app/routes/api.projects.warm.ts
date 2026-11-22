import { createFileRoute } from "@tanstack/react-router";

import { readSession } from "../features/auth/auth.server";
import { reserveWarmProject, startWarmProject } from "../features/projects/warm.server";

/** Same-origin POST from the new-thread page: reserve the owner's warm id and start its sandbox. */
async function warm(request: Request) {
  const origin = URL.parse(process.env.BETTER_AUTH_URL ?? "");
  if (!origin) return new Response("Local chat is unavailable", { status: 503 });
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return new Response("Forbidden", { status: 403 });
  if (request.headers.get("origin") !== origin.origin)
    return new Response("Forbidden", { status: 403 });
  const session = await readSession(request.headers);
  if (!session) return new Response("Sign in to continue", { status: 401 });
  if (!session.enabled) return new Response("Forbidden", { status: 403 });
  const { id, started } = reserveWarmProject(session.ownerId);
  // The start outlives this request; a failure only means the first send starts cold. A
  // reviewer's app starts when it is created, once their other apps made room.
  if (started && !session.reviewer)
    void startWarmProject(session.ownerId, id).catch((error) =>
      console.error("Speculative sandbox start failed", id, error),
    );
  return Response.json({ warmId: id }, { headers: { "cache-control": "private, no-store" } });
}

export const Route = createFileRoute("/api/projects/warm")({
  server: { handlers: { POST: ({ request }) => warm(request) } },
});
