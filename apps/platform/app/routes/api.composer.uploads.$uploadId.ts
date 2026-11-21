import { isComposerImageMediaType } from "@doable/protocol/composer-attachment";
import { createFileRoute } from "@tanstack/react-router";

import { readSession } from "../features/auth/auth.server";
import { ComposerUploadError, readUpload } from "../features/projects/uploads.server";

const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };

// RFC 6266/5987: an ASCII fallback plus the UTF-8 name, with no characters that end the value.
function contentDisposition(type: "inline" | "attachment", name: string) {
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="attachment"; filename*=UTF-8''${encoded}`;
}

async function download(request: Request, uploadId: string) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none")
    return Response.json({ error: "Forbidden" }, { status: 403, headers });
  const session = await readSession(request.headers);
  if (!session) return Response.json({ error: "Sign in to continue" }, { status: 401, headers });
  if (!session.enabled) return Response.json({ error: "Forbidden" }, { status: 403, headers });
  try {
    const { upload, body } = await readUpload(session.ownerId, uploadId);
    // Only raster images the browser renders safely open in place; everything else downloads.
    const inline = upload.image && isComposerImageMediaType(upload.mediaType);
    return new Response(body.stream(), {
      headers: {
        ...headers,
        "content-type": upload.mediaType,
        "content-length": String(upload.byteLength),
        "content-disposition": contentDisposition(inline ? "inline" : "attachment", upload.name),
        "content-security-policy": "sandbox; default-src 'none'",
      },
    });
  } catch (error) {
    if (error instanceof ComposerUploadError)
      return Response.json({ error: error.message }, { status: error.status, headers });
    return Response.json({ error: "The upload is unavailable. Retry." }, { status: 503, headers });
  }
}

export const Route = createFileRoute("/api/composer/uploads/$uploadId")({
  server: {
    handlers: { GET: ({ request, params }) => download(request, params.uploadId) },
  },
});
