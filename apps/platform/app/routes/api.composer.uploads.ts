import { createFileRoute } from "@tanstack/react-router";

import { readSession } from "../features/auth/auth.server";
import { ComposerUploadError, createUpload } from "../features/projects/uploads.server";

async function upload(request: Request) {
  const headers = { "cache-control": "no-store" };
  const origin = URL.parse(process.env.BETTER_AUTH_URL ?? "");
  if (!origin || request.headers.get("origin") !== origin.origin)
    return Response.json(
      { error: "Cross-origin upload is not allowed." },
      { status: 403, headers },
    );
  const session = await readSession(request.headers);
  if (!session) return Response.json({ error: "Sign in to continue" }, { status: 401, headers });
  if (!session.enabled) return Response.json({ error: "Forbidden" }, { status: 403, headers });
  if (session.reviewer)
    return Response.json(
      { error: "Uploads are unavailable for reviewer accounts." },
      { status: 403, headers },
    );
  try {
    return Response.json(await createUpload(request, session.ownerId), { status: 201, headers });
  } catch (error) {
    if (error instanceof ComposerUploadError)
      return Response.json({ error: error.message }, { status: error.status, headers });
    return Response.json(
      { error: "Upload did not complete. Retry the file." },
      { status: 503, headers },
    );
  }
}

export const Route = createFileRoute("/api/composer/uploads")({
  server: { handlers: { POST: ({ request }) => upload(request) } },
});
