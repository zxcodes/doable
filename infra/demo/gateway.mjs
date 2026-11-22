import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { realpathSync } from "node:fs";
import { createServer, request } from "node:http";
import { isIP, isIPv4 } from "node:net";
import { pipeline } from "node:stream";
import { fileURLToPath } from "node:url";

const cookie = "__Host-doable-preview";
// The claim link lives 10 minutes; the cookie it becomes slides while the preview is in use, so
// an open iframe keeps working without a new link. Scope stays one thread host per cookie.
const cookieSeconds = 3600;
const slideSeconds = 300;

const digest = (value) =>
  createHash("sha256")
    .update(value ?? "")
    .digest();
/** Constant-time equality for header secrets of any length. */
const sameSecret = (given, expected) => timingSafeEqual(digest(String(given ?? "")), expected);

/**
 * The preview gateway in front of the web server (Nitro on loopback) and each thread's preview
 * port. A dropped connection on either side only ends that request; it never throws.
 */
export function createGateway({
  appHost,
  previewSuffix,
  secret,
  originKey,
  previewKey,
  web = { host: "127.0.0.1", port: 3001 },
  previewPort = 5173,
  runtimePort = 8080,
  target = webTarget(web),
}) {
  if (![secret, originKey, previewKey].every((value) => value?.length >= 32))
    throw new Error("Missing gateway secrets");
  const suffix = `.${previewSuffix}`;
  const originDigest = digest(originKey);
  const previewDigest = digest(previewKey);

  function previewId(req) {
    const host = req.headers.host ?? "";
    if (!host.endsWith(suffix) || !sameSecret(req.headers["x-doable-origin"], previewDigest))
      return null;
    const id = host.slice(0, -suffix.length);
    return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(id) ? id : null;
  }

  // Claim links and cookies sign different scopes, so neither is accepted as the other.
  const sign = (scope, id, expires) =>
    createHmac("sha256", secret).update(`preview-${scope}:${id}:${expires}`).digest();

  /** The token's expiry in seconds, or null when it is malformed, forged or expired. */
  function tokenExpiry(scope, id, token) {
    const parts = /^(\d{1,12})\.([a-f0-9]{64})$/u.exec(token ?? "");
    if (!parts || Number(parts[1]) <= Math.floor(Date.now() / 1000)) return null;
    return timingSafeEqual(sign(scope, id, parts[1]), Buffer.from(parts[2], "hex"))
      ? Number(parts[1])
      : null;
  }

  function mintCookie(id) {
    const expires = Math.floor(Date.now() / 1000) + cookieSeconds;
    const token = `${expires}.${sign("cookie", id, String(expires)).toString("hex")}`;
    return `${cookie}=${token}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${cookieSeconds}`;
  }

  /** A fresh cookie when the current one has less than slideSeconds left, otherwise null. */
  function slidingCookie(id, expires) {
    return expires - Math.floor(Date.now() / 1000) < slideSeconds ? mintCookie(id) : null;
  }

  // The runtime counts this as preview use only: it delays the idle exit, never retirement.
  function keepPreviewAlive(data, stream) {
    const touch = () =>
      void fetch(`http://${data.host}:${runtimePort}/preview-lease`, {
        method: "POST",
        headers: { authorization: `Bearer ${data.authority}` },
        signal: AbortSignal.timeout(2000),
      })
        .then((response) => response.body?.cancel())
        .catch(() => undefined);
    touch();
    const timer = setInterval(touch, 20_000);
    stream.once("close", () => clearInterval(timer));
  }

  const gateway = createServer(async (req, res) => {
    if (req.url === "/_doable/health") {
      res.writeHead(200).end("ok");
      return;
    }
    if (req.headers.host === appHost && sameSecret(req.headers["x-doable-origin"], originDigest)) {
      if (new URL(req.url, `https://${appHost}`).pathname.startsWith("/_doable/")) {
        res.writeHead(404).end();
        return;
      }
      const headers = { ...req.headers, "x-forwarded-proto": "https" };
      delete headers["x-doable-origin"];
      // The authenticated CloudFront origin appends the viewer, then our ALB appends the edge.
      // Ignore all viewer-supplied prefixes and always replace the internal single-IP header.
      const chain = String(req.headers["x-forwarded-for"] ?? "").split(",");
      const viewer = chain.at(-2)?.trim() ?? "";
      headers["x-doable-client-ip"] = isIP(viewer) && isIP(chain.at(-1).trim()) ? viewer : "";
      proxy(
        req,
        res,
        { host: web.host, port: web.port, method: req.method, path: req.url, headers },
        (replied) => replied,
      );
      return;
    }
    const id = previewId(req);
    if (!id || !req.url?.startsWith("/") || req.url.startsWith("//")) {
      res.writeHead(404).end();
      return;
    }
    const url = new URL(req.url, `https://${req.headers.host}`);
    const claim = url.searchParams.get("_doable");
    if (req.method === "GET" && tokenExpiry("claim", id, claim) !== null) {
      url.searchParams.delete("_doable");
      res
        .writeHead(303, {
          location: `https://${req.headers.host}${url.pathname}${url.search}`,
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
          "set-cookie": mintCookie(id),
        })
        .end();
      return;
    }
    const expires = tokenExpiry("cookie", id, previewCookie(req));
    if (expires === null) {
      res.writeHead(403).end();
      return;
    }
    const renewed = slidingCookie(id, expires);
    const data = await target(id);
    if (res.destroyed) return;
    if (!data) {
      res.writeHead(503).end("Preview is not running");
      return;
    }
    keepPreviewAlive(data, res);
    proxy(
      req,
      res,
      {
        host: data.host,
        port: previewPort,
        method: req.method,
        path: req.url,
        headers: { ...proxyHeaders(req), host: `localhost:${previewPort}` },
      },
      (replied) => {
        const headers = {
          ...replied,
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
        };
        delete headers["set-cookie"];
        if (renewed) headers["set-cookie"] = renewed;
        return headers;
      },
    );
  });

  gateway.on("upgrade", async (req, socket, head) => {
    // Before any await: a browser that resets while the target resolves must not throw.
    socket.on("error", () => socket.destroy());
    const id = previewId(req);
    const expires = id ? tokenExpiry("cookie", id, previewCookie(req)) : null;
    if (!id || expires === null || !req.url?.startsWith("/") || req.url.startsWith("//")) {
      socket.destroy();
      return;
    }
    const renewed = slidingCookie(id, expires);
    const data = await target(id);
    if (!data || socket.destroyed) {
      socket.destroy();
      return;
    }
    const upstream = request({
      host: data.host,
      port: previewPort,
      path: req.url,
      headers: { ...proxyHeaders(req), host: `localhost:${previewPort}` },
    });
    upstream.on("upgrade", (response, remote, buffered) => {
      remote.on("error", () => socket.destroy());
      socket.on("error", () => remote.destroy());
      socket.once("close", () => remote.destroy());
      if (socket.destroyed) {
        remote.destroy();
        return;
      }
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\n${[
          ...response.rawHeaders.flatMap((value, i, headers) =>
            i % 2 || value.toLowerCase() === "set-cookie" ? [] : [`${value}: ${headers[i + 1]}`],
          ),
          ...(renewed ? [`Set-Cookie: ${renewed}`] : []),
        ].join("\r\n")}\r\n\r\n`,
      );
      if (head.length) remote.write(head);
      if (buffered.length) socket.write(buffered);
      keepPreviewAlive(data, socket);
      socket.pipe(remote).pipe(socket);
    });
    upstream.on("response", (response) => {
      response.resume();
      socket.destroy();
    });
    upstream.on("error", () => socket.destroy());
    socket.once("close", () => upstream.destroy());
    upstream.end();
  });

  return gateway;
}

function previewCookie(req) {
  return req.headers.cookie
    ?.split(/;\s*/u)
    .find((entry) => entry.startsWith(`${cookie}=`))
    ?.slice(cookie.length + 1);
}

/** Relays `req` to `options`, answering 502 if the upstream fails before its headers. */
function proxy(req, res, options, replyHeaders) {
  const upstream = request(options, (reply) => {
    res.writeHead(reply.statusCode, replyHeaders(reply.headers));
    // A reset mid-body ends the browser's response too, instead of an unhandled error.
    pipeline(reply, res, () => undefined);
  });
  res.once("close", () => upstream.destroy());
  upstream.once("error", () => {
    if (res.headersSent) res.destroy();
    else res.writeHead(502).end();
  });
  req.once("error", () => upstream.destroy());
  req.pipe(upstream);
}

function proxyHeaders(req) {
  return Object.fromEntries(
    Object.entries(req.headers).filter(
      ([key]) =>
        [
          "accept",
          "accept-language",
          "content-type",
          "content-length",
          "range",
          "origin",
          "connection",
          "upgrade",
        ].includes(key) || key.startsWith("sec-websocket-"),
    ),
  );
}

/** The web's private lookup of a running thread's address and bearer, cached for 5 seconds. */
function webTarget(web) {
  const targets = new Map();
  return (id) => {
    const now = Date.now();
    const cached = targets.get(id);
    if (cached && cached.until > now) return cached.promise;
    const promise = fetch(`http://${web.host}:${web.port}/_doable/preview-target?id=${id}`, {
      signal: AbortSignal.timeout(5000),
    })
      .then(async (response) => {
        if (!response.ok) {
          await response.body?.cancel();
          return null;
        }
        const data = await response.json();
        return isIPv4(data.host) && /^[a-f0-9]{64}$/u.test(data.authority) ? data : null;
      })
      .catch(() => null);
    targets.set(id, { until: now + 5000, promise });
    return promise;
  };
}

// `import.meta.main` exists from Node 24.2; older runtimes compare the entry script's path.
const entry = process.argv[1] ? realpathSync(process.argv[1]) : null;
if (import.meta.main ?? entry === realpathSync(fileURLToPath(import.meta.url))) {
  const gateway = createGateway({
    appHost: new URL(process.env.BETTER_AUTH_URL).hostname,
    previewSuffix: process.env.DOABLE_PREVIEW_SUFFIX,
    secret: process.env.DOABLE_SANDBOX_SECRET,
    originKey: process.env.DOABLE_APP_ORIGIN_KEY,
    previewKey: process.env.DOABLE_PREVIEW_ORIGIN_KEY,
  });
  process.env.NITRO_HOST = "127.0.0.1";
  process.env.NITRO_PORT = "3001";
  await import("./server/index.mjs");
  gateway.listen(3000, "0.0.0.0");
}
