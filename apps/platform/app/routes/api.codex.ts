import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { readSession } from "../features/auth/auth.server";
import {
  codexConnected,
  disconnectCodex,
  pollCodexConnection,
  startCodexConnection,
} from "../features/projects/codex-connection.server";

const headers = { "cache-control": "private, no-store" };
const action = z.strictObject({ action: z.enum(["start", "poll", "disconnect"]) });

async function connection(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none")
    return new Response(null, { status: 403, headers });
  if (
    request.method === "POST" &&
    request.headers.get("origin") !== URL.parse(process.env.BETTER_AUTH_URL ?? "")?.origin
  )
    return new Response(null, { status: 403, headers });
  const session = await readSession(request.headers);
  if (!session?.enabled) return new Response(null, { status: session ? 403 : 401, headers });
  try {
    if (request.method === "GET")
      return Response.json({ connected: await codexConnected(session.ownerId) }, { headers });
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
      return new Response(null, { status: 415, headers });
    const input = action.safeParse(await request.json().catch(() => null));
    if (!input.success) return new Response(null, { status: 400, headers });
    if (input.data.action === "disconnect") {
      await disconnectCodex(session.ownerId);
      return Response.json({ connected: false }, { headers });
    }
    const result =
      input.data.action === "start"
        ? await startCodexConnection(session.ownerId)
        : await pollCodexConnection(session.ownerId);
    return Response.json(result, { headers });
  } catch {
    return Response.json({ error: "Could not connect ChatGPT. Retry." }, { status: 502, headers });
  }
}

export const Route = createFileRoute("/api/codex")({
  server: {
    handlers: {
      GET: ({ request }) => connection(request),
      POST: ({ request }) => connection(request),
    },
  },
});
