import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

// The gateway runs Nitro in the same process, so a socket error it fails to handle takes the
// whole web app down. These tests run it in a child process and check it survives resets.
const secret = "s".repeat(32);
const originKey = "o".repeat(32);
const previewKey = "p".repeat(32);
const appHost = "doable.test";
const suffix = "preview.doable.test";
const id = "0e9f8f6c-3d2b-4c1a-9e8d-7f6a5b4c3d2e";

const listen = (server) =>
  new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

// Each upstream sends its headers and part of the body, then resets the connection.
const resetting = () =>
  createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/plain", "content-length": "100000" });
    res.write("partial");
    setTimeout(() => res.socket.resetAndDestroy(), 50);
  });

let web;
let preview;
let lease;
let child;
let gatewayPort;
let dir;

before(async () => {
  web = resetting();
  preview = resetting();
  lease = createServer((req, res) => res.writeHead(204).end());
  const [webPort, previewPort, leasePort] = await Promise.all([web, preview, lease].map(listen));
  dir = await mkdtemp(join(tmpdir(), "doable-gateway-"));
  const script = join(dir, "run.mjs");
  await writeFile(
    script,
    `import { createGateway } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "gateway.mjs")).href)};
const gateway = createGateway({
  appHost: ${JSON.stringify(appHost)}, previewSuffix: ${JSON.stringify(suffix)},
  secret: ${JSON.stringify(secret)}, originKey: ${JSON.stringify(originKey)}, previewKey: ${JSON.stringify(previewKey)},
  web: { host: "127.0.0.1", port: ${webPort} }, previewPort: ${previewPort}, runtimePort: ${leasePort},
  // A slow lookup leaves time for the browser to reset an upgrade while it waits.
  target: () => new Promise((resolve) => setTimeout(resolve, 300, { host: "127.0.0.1", authority: "${"a".repeat(64)}" })),
});
gateway.listen(0, "127.0.0.1", () => console.log(gateway.address().port));
`,
  );
  child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "inherit"] });
  gatewayPort = await new Promise((resolve) =>
    child.stdout.once("data", (data) => resolve(Number(String(data)))),
  );
});

after(async () => {
  child?.kill();
  for (const server of [web, preview, lease]) server?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

function get(headers, path = "/") {
  return new Promise((resolve) => {
    const req = request({ host: "127.0.0.1", port: gatewayPort, path, headers }, (res) => {
      res.on("data", () => undefined);
      res.on("end", () =>
        resolve({ status: res.statusCode, headers: res.headers, complete: true }),
      );
      res.on("error", () => resolve({ status: res.statusCode, complete: false }));
      res.on("aborted", () => resolve({ status: res.statusCode, complete: false }));
    });
    req.on("error", () => resolve({ status: null, complete: false }));
    req.end();
  });
}

const token = (scope, expires = Math.floor(Date.now() / 1000) + 600) =>
  `${expires}.${createHmac("sha256", secret).update(`preview-${scope}:${id}:${expires}`).digest("hex")}`;
function previewHeaders(cookie) {
  const headers = { host: `${id}.${suffix}`, "x-doable-origin": previewKey };
  if (cookie) headers.cookie = `__Host-doable-preview=${cookie}`;
  return headers;
}

async function assertAlive() {
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(child.exitCode, null, "the gateway process exited");
  const health = await get({ host: "anything" }, "/_doable/health");
  assert.equal(health.status, 200);
}

test("an app response reset after its headers ends that response, not the process", async () => {
  const reply = await get({ host: appHost, "x-doable-origin": originKey });
  assert.equal(reply.status, 200);
  assert.equal(reply.complete, false);
  await assertAlive();
});

test("a preview response reset after its headers ends that response, not the process", async () => {
  const reply = await get(previewHeaders(token("cookie")));
  assert.equal(reply.status, 200);
  assert.equal(reply.complete, false);
  await assertAlive();
});

test("a browser that resets an upgrade while the target resolves does not crash the process", async () => {
  const socket = connect(gatewayPort, "127.0.0.1");
  await new Promise((resolve) => socket.once("connect", resolve));
  socket.write(
    [
      "GET /hmr HTTP/1.1",
      `Host: ${id}.${suffix}`,
      `x-doable-origin: ${previewKey}`,
      `Cookie: __Host-doable-preview=${token("cookie")}`,
      "Connection: Upgrade",
      "Upgrade: websocket",
      "Sec-WebSocket-Version: 13",
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
      "",
      "",
    ].join("\r\n"),
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  socket.resetAndDestroy();
  await new Promise((resolve) => setTimeout(resolve, 400));
  await assertAlive();
});

test("a claim link is not a cookie, and a cookie is not a claim link", async () => {
  assert.equal((await get(previewHeaders(token("claim")))).status, 403);
  const claimed = await get(previewHeaders(), `/?_doable=${token("cookie")}`);
  assert.equal(claimed.status, 403);
  const redirected = await get(previewHeaders(), `/?_doable=${token("claim")}`);
  assert.equal(redirected.status, 303);
  assert.match(redirected.headers["set-cookie"][0], /^__Host-doable-preview=\d+\.[a-f0-9]{64};/u);
});

test("a wrong origin key is not served", async () => {
  const reply = await get({
    ...previewHeaders(token("cookie")),
    "x-doable-origin": "x".repeat(32),
  });
  assert.equal(reply.status, 404);
});
