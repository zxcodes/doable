/** The agent's dev server; Doable previews only this port. */
const PREVIEW_PORT = "5173";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]"]);

/** An http(s) link with a host, or null for anything a reply must not open. */
export function externalHref(url: string): string | null {
  const href = url.trim();
  if (!href || /[\\\p{Cc}]/u.test(href) || !/^https?:\/\//i.test(href)) return null;
  try {
    return new URL(href).hostname ? href : null;
  } catch {
    return null;
  }
}

/**
 * The path a reply's link opens in Preview: the sandbox's own dev server address (the agent sees
 * it on loopback) or the thread's preview origin. Null for every other link.
 */
export function previewPath(href: string, previewOrigin?: string): string | null {
  try {
    const url = new URL(href);
    if (url.username || url.password) return null;
    const path = `${url.pathname}${url.search}${url.hash}`;
    if (previewOrigin && url.origin === previewOrigin) return path;
    return url.protocol === "http:" && url.port === PREVIEW_PORT && LOOPBACK.has(url.hostname)
      ? path
      : null;
  } catch {
    return null;
  }
}
