import { createMiddleware, createStart } from "@tanstack/react-start";

import { findFargateSandbox } from "./features/projects/sandbox-fargate.server";

const canonicalOrigin = createMiddleware().server(({ next, request }) => {
  if (request.method !== "GET" && request.method !== "HEAD") return next();

  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/")) return next();
  const target = URL.parse(process.env.BETTER_AUTH_URL ?? "");
  // Fargate's loopback-only Nitro listener sits behind the gateway, which sets this header.
  if (
    process.env.DOABLE_SANDBOX_DRIVER === "fargate" &&
    request.headers.get("x-forwarded-proto") === "https"
  )
    url.protocol = "https:";
  if (!target || target.origin === url.origin) return next();

  // Copy path and query, never the authority, even for a path starting with //.
  target.pathname = url.pathname;
  target.search = url.search;
  return new Response(null, {
    status: 307,
    headers: { location: target.href, "cache-control": "no-store" },
  });
});

const previewTarget = createMiddleware().server(async ({ next, request }) => {
  if (process.env.DOABLE_SANDBOX_DRIVER !== "fargate") return next();
  const url = new URL(request.url);
  if (url.pathname !== "/_doable/preview-target") return next();
  const projectId = url.searchParams.get("id");
  if (!projectId || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(projectId))
    return new Response(null, { status: 404 });
  const sandbox = await findFargateSandbox(projectId);
  if (!sandbox) return new Response(null, { status: 404 });
  return Response.json({ host: sandbox.runtime.hostname, authority: sandbox.authority });
});

export const startInstance = createStart(() => ({
  requestMiddleware: [previewTarget, canonicalOrigin],
}));
