import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { readSession } from "../features/auth/auth.server";
import {
  CLAUDE_SETUP_TOKEN_PROBLEM,
  ClaudeSetupTokenSchema,
} from "../features/connections/claude-connection";
import { pushClaudeAccess } from "../features/projects/agent-access.server";
import {
  claudeConnectionStatus,
  removeClaudeToken,
  saveClaudeToken,
} from "../features/projects/claude-connection.server";

const headers = { "cache-control": "private, no-store" };
const action = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("connect"), token: z.string().max(8192) }),
  z.strictObject({ action: z.literal("remove") }),
]);

// Running Claude sandboxes hear of the change at once; a running turn keeps its token.
function announce(ownerId: string) {
  return pushClaudeAccess(ownerId).catch(() =>
    console.error("Could not tell running sandboxes about the Claude connection"),
  );
}

// The token is never logged, echoed or returned: answers carry the status only.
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
      return Response.json({ status: await claudeConnectionStatus(session.ownerId) }, { headers });
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
      return new Response(null, { status: 415, headers });
    const input = action.safeParse(await request.json().catch(() => null));
    if (!input.success) return new Response(null, { status: 400, headers });
    if (input.data.action === "remove") {
      await removeClaudeToken(session.ownerId);
      void announce(session.ownerId);
      return Response.json({ status: "not-connected" }, { headers });
    }
    const token = ClaudeSetupTokenSchema.safeParse(input.data.token.trim());
    if (!token.success)
      return Response.json({ error: CLAUDE_SETUP_TOKEN_PROBLEM }, { status: 400, headers });
    await saveClaudeToken(session.ownerId, token.data);
    void announce(session.ownerId);
    return Response.json({ status: "connected" }, { headers });
  } catch {
    return Response.json(
      { error: "Could not update the Claude connection. Retry." },
      { status: 502, headers },
    );
  }
}

export const Route = createFileRoute("/api/claude")({
  server: {
    handlers: {
      GET: ({ request }) => connection(request),
      POST: ({ request }) => connection(request),
    },
  },
});
