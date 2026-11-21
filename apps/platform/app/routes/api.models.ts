import { createFileRoute } from "@tanstack/react-router";

import { readSession } from "../features/auth/auth.server";
import { getModelCatalog } from "../features/projects/models.server";
import { ThreadAgentSchema } from "../features/projects/store.server";

const headers = { "cache-control": "no-store" };

async function models(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none")
    return Response.json({ error: "Forbidden" }, { status: 403, headers });
  const session = await readSession(request.headers);
  if (!session) return Response.json({ error: "Sign in to continue" }, { status: 401, headers });
  if (!session.enabled) return Response.json({ error: "Forbidden" }, { status: 403, headers });
  const agent = ThreadAgentSchema.safeParse(
    new URL(request.url).searchParams.get("agent") ?? "claude",
  );
  if (!agent.success) return new Response(null, { status: 400, headers });
  try {
    return Response.json(await getModelCatalog(agent.data), { headers });
  } catch {
    return Response.json(
      { error: "Could not load the agent's models. Retry." },
      { status: 502, headers },
    );
  }
}

export const Route = createFileRoute("/api/models")({
  server: { handlers: { GET: ({ request }) => models(request) } },
});
