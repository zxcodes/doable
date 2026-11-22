import "@tanstack/react-start/server-only";
import { z } from "zod";

import { readSession } from "../auth/auth.server";
import { pushClaudeAccess } from "../projects/agent-access.server";
import {
  claudeConnectionStatus,
  removeClaudeToken,
  saveClaudeToken,
} from "../projects/claude-connection.server";
import { CLAUDE_SETUP_TOKEN_PROBLEM, ClaudeSetupTokenSchema } from "./claude-connection";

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
/** `/api/claude`: the pasted Claude Code setup token (CONTRACT.md "Chat and status"). */
export async function claudeConnectionResponse(request: Request) {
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
  // Reviewers' Claude apps run on Doable's server token; they cannot paste one of their own.
  if (session.reviewer)
    return request.method === "GET"
      ? Response.json({ status: "not-connected", provided: true }, { headers })
      : Response.json(
          { error: "Reviewer accounts use Doable's server token." },
          { status: 403, headers },
        );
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
