import { createMiddleware, createStart } from "@tanstack/react-start";

const canonicalOrigin = createMiddleware().server(({ next, request }) => {
  if (request.method !== "GET" && request.method !== "HEAD") return next();

  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/")) return next();
  const target = URL.parse(process.env.BETTER_AUTH_URL ?? "");
  if (!target || target.origin === url.origin) return next();

  // Copy path and query, never the authority, even for a path starting with //.
  target.pathname = url.pathname;
  target.search = url.search;
  return new Response(null, {
    status: 307,
    headers: { location: target.href, "cache-control": "no-store" },
  });
});

export const startInstance = createStart(() => ({ requestMiddleware: [canonicalOrigin] }));
