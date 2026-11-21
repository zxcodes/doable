import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, request } from "node:http";
import { isIPv4 } from "node:net";

const appHost = new URL(process.env.BETTER_AUTH_URL).hostname;
const suffix = `.${process.env.DOABLE_PREVIEW_SUFFIX}`;
const secret = process.env.DOABLE_SANDBOX_SECRET;
const originKey = process.env.DOABLE_APP_ORIGIN_KEY;
const previewKey = process.env.DOABLE_PREVIEW_ORIGIN_KEY;
if (![secret, originKey, previewKey].every((value) => value?.length >= 32))
  throw new Error("Missing gateway secrets");
const cookie = "__Host-doable-preview";

function previewId(req) {
  const host = req.headers.host ?? "";
  if (!host.endsWith(suffix) || req.headers["x-doable-origin"] !== previewKey) return null;
  const id = host.slice(0, -suffix.length);
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(id) ? id : null;
}

function validToken(id, token) {
  const parts = /^(\d{1,12})\.([a-f0-9]{64})$/u.exec(token ?? "");
  if (!parts || Number(parts[1]) <= Math.floor(Date.now() / 1000)) return false;
  const signature = createHmac("sha256", secret).update(`preview:${id}:${parts[1]}`).digest();
  return timingSafeEqual(signature, Buffer.from(parts[2], "hex"));
}

function previewCookie(req) {
  return req.headers.cookie
    ?.split(/;\s*/u)
    .find((entry) => entry.startsWith(`${cookie}=`))
    ?.slice(cookie.length + 1);
}

const targets = new Map();
function target(id) {
  const now = Date.now();
  const cached = targets.get(id);
  if (cached && cached.until > now) return cached.promise;
  const promise = fetch(`http://127.0.0.1:3001/_doable/preview-target?id=${id}`, {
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
}

function keepPreviewAlive(data, stream) {
  const touch = () =>
    void fetch(`http://${data.host}:8080/preview-lease`, {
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

const gateway = createServer(async (req, res) => {
  if (req.url === "/_doable/health") {
    res.writeHead(200).end("ok");
    return;
  }
  if (req.headers.host === appHost && req.headers["x-doable-origin"] === originKey) {
    if (new URL(req.url, `https://${appHost}`).pathname.startsWith("/_doable/")) {
      res.writeHead(404).end();
      return;
    }
    const headers = { ...req.headers, "x-forwarded-proto": "https" };
    delete headers["x-doable-origin"];
    const upstream = request(
      { host: "127.0.0.1", port: 3001, method: req.method, path: req.url, headers },
      (reply) => {
        res.writeHead(reply.statusCode, reply.headers);
        reply.pipe(res);
      },
    );
    res.once("close", () => upstream.destroy());
    upstream.once("error", () => res.writeHead(502).end());
    req.pipe(upstream);
    return;
  }
  const id = previewId(req);
  if (!id || !req.url?.startsWith("/") || req.url.startsWith("//")) {
    res.writeHead(404).end();
    return;
  }
  const url = new URL(req.url, `https://${req.headers.host}`);
  const claim = url.searchParams.get("_doable");
  if (req.method === "GET" && validToken(id, claim)) {
    url.searchParams.delete("_doable");
    res
      .writeHead(303, {
        location: `https://${req.headers.host}${url.pathname}${url.search}`,
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "set-cookie": `${cookie}=${claim}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600`,
      })
      .end();
    return;
  }
  if (!validToken(id, previewCookie(req))) {
    res.writeHead(403).end();
    return;
  }
  const data = await target(id);
  if (!data) {
    res.writeHead(503).end("Preview is not running");
    return;
  }
  keepPreviewAlive(data, res);
  const upstream = request(
    {
      host: data.host,
      port: 5173,
      method: req.method,
      path: req.url,
      headers: { ...proxyHeaders(req), host: "localhost:5173" },
    },
    (reply) => {
      const headers = {
        ...reply.headers,
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      };
      delete headers["set-cookie"];
      res.writeHead(reply.statusCode, headers);
      reply.pipe(res);
    },
  );
  res.once("close", () => upstream.destroy());
  upstream.once("error", () => res.writeHead(502).end());
  req.pipe(upstream);
});

gateway.on("upgrade", async (req, socket, head) => {
  const id = previewId(req);
  if (
    !id ||
    !validToken(id, previewCookie(req)) ||
    !req.url?.startsWith("/") ||
    req.url.startsWith("//")
  ) {
    socket.destroy();
    return;
  }
  const data = await target(id);
  if (!data || socket.destroyed) {
    socket.destroy();
    return;
  }
  const upstream = request({
    host: data.host,
    port: 5173,
    path: req.url,
    headers: { ...proxyHeaders(req), host: "localhost:5173" },
  });
  upstream.on("upgrade", (response, remote, buffered) => {
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\n${response.rawHeaders.flatMap((value, i, headers) => (i % 2 || value.toLowerCase() === "set-cookie" ? [] : [`${value}: ${headers[i + 1]}`])).join("\r\n")}\r\n\r\n`,
    );
    if (head.length) remote.write(head);
    if (buffered.length) socket.write(buffered);
    keepPreviewAlive(data, socket);
    socket.on("error", () => remote.destroy());
    remote.on("error", () => socket.destroy());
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

process.env.NITRO_HOST = "127.0.0.1";
process.env.NITRO_PORT = "3001";
await import("./server/index.mjs");
gateway.listen(3000, "0.0.0.0");
