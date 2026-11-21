import { createReadStream } from "node:fs";
import { mkdir, open, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";

// This is a local stand-in, not an S3 server or authenticated production storage.
const root = "/objects";
const previewBucket = "doable-local-preview";
const maxBytes = 25 * 1024 * 1024;
const contentTypes = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  webp: "image/webp",
};

async function respond(req, res, publicPreview) {
  const url = new URL(req.url, "http://localhost");
  const key = decodeURIComponent(url.pathname.slice(1));
  const name = publicPreview ? `${previewBucket}/${key}` : key;
  const validPreview = /^doable-local-preview\/previews\/[\da-f-]{36}\/.+$/u.test(name);
  const validExport =
    /^doable-local-export\/commits\/[\da-f-]{36}\/[\da-f-]{36}\/[\da-f]{40}\.json$/u.test(name);
  if (
    !(validPreview || (!publicPreview && validExport)) ||
    name
      .split("/")
      .some((part) => !part || part === "." || part === ".." || /[\\\p{Cc}]/u.test(part))
  )
    return res.writeHead(404).end();

  const path = join(root, name);
  if (req.method === "GET" && (publicPreview || validExport)) {
    const { size } = await stat(path);
    const mime = contentTypes[path.split(".").at(-1)] ?? "application/octet-stream";
    if (publicPreview) res.setHeader("Access-Control-Allow-Origin", "*");
    res.writeHead(200, {
      "Content-Type": mime,
      "Content-Length": size,
      "X-Content-Type-Options": "nosniff",
    });
    await pipeline(createReadStream(path), res);
    return;
  }
  if (publicPreview || req.method !== "PUT" || req.headers["if-none-match"] !== "*") {
    return res.writeHead(405).end();
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) return res.writeHead(413).end();
    chunks.push(chunk);
  }
  await mkdir(dirname(path), { recursive: true });
  const file = await open(path, "wx");
  try {
    await file.writeFile(Buffer.concat(chunks));
  } finally {
    await file.close();
  }
  res.end();
}

for (const [port, publicPreview] of [
  [8081, false],
  [8082, true],
]) {
  createServer((req, res) => {
    if (!publicPreview && req.method === "POST" && req.url === "/") {
      req.resume();
      res.setHeader("Content-Type", "text/xml");
      return res.end(
        "<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>arn:aws:iam::280545917044:role/doable-local</Arn></GetCallerIdentityResult></GetCallerIdentityResponse>",
      );
    }
    return respond(req, res, publicPreview).catch((error) => {
      if (res.headersSent) return res.destroy();
      return res
        .writeHead(error.code === "ENOENT" ? 404 : error.code === "EEXIST" ? 412 : 500)
        .end();
    });
  }).listen(port, "0.0.0.0");
}
