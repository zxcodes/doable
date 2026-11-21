import { execFile, spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { appendFile, cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { promisify, stripVTControlCharacters } from "node:util";

import { captureTree, inspectProject, listProjectTree, readTerminalTail, turnChanges } from "./workbench.mjs";

// Local, allowlisted operator only. The web server is the sole caller. Browser
// previews use a different port; this service never forwards arbitrary URLs.
const root = "/mnt/workspace/chat";
const cwd = `${root}/app`;
const journal = `${root}/events.jsonl`;
const socketTokenFile = `${root}/bridge-token`;
const terminalLog = `${root}/preview.log`;
const token = (await readFile("/run/secrets/doable-claude-token", "utf8")).trim();
if (!/^sk-ant-oat01-[\w-]+$/u.test(token)) throw new Error("Claude subscription not connected");
const authority = process.env.DOABLE_CHAT_AUTHORITY;
if (!authority || authority.length < 32) throw new Error("Missing local chat authority");
await mkdir(cwd, { recursive: true });
const gitEnv = { HOME: process.env.HOME, PATH: process.env.PATH };
const exec = promisify(execFile);
const runGit = (options, args) => exec("git", ["--no-replace-objects", ...args], {
  cwd, env: gitEnv, timeout: 5000, maxBuffer: 512 * 1024, ...options,
});
if ((await readdir(cwd)).length === 0) {
  await cp("/opt/doable/chat-template", cwd, { recursive: true, verbatimSymlinks: true });
  await runGit({}, ["init", "-q", "-b", "main"]);
  await runGit({}, ["config", "user.name", "Doable"]);
  await runGit({}, ["config", "user.email", "doable@localhost"]);
  await runGit({}, ["add", "--all"]);
  await runGit({}, ["commit", "-qm", "Start from the Doable template"]);
}
const socketToken = crypto.randomUUID();
await writeFile(socketTokenFile, socketToken, { mode: 0o600 });

let active = false;
let queued = null;
let last = 0;
let socket;
let bridge;
let tail = Promise.resolve();
const listeners = new Set();
function serial(work) {
  const next = tail.then(work);
  tail = next.catch(() => undefined);
  return next;
}

async function* history() {
  if (!(await Bun.file(journal).exists())) return;
  for await (const line of createInterface({ input: createReadStream(journal) })) {
    yield JSON.parse(line);
  }
}
for await (const event of history()) {
  last = event.index;
  if (event.kind === "message") active = true;
  if (event.kind === "queue") queued = event.data;
  if (event.kind === "end") active = false;
}
async function record(kind, data) {
  const text = JSON.stringify({ index: last + 1, at: new Date().toISOString(), kind, data }).replaceAll(token, "[redacted]");
  await appendFile(journal, `${text}\n`, { mode: 0o600 });
  last++;
  for (const send of listeners) send(text);
}
if (active) {
  await record("end", { error: "The sandbox stopped while Claude was working." });
  active = false;
}

const instructions = [
  "You are in the Doable app workspace. Use your normal tools to inspect, edit, run installs and run tests.",
  "For a web app, start or reuse its dev server listening on 0.0.0.0 port 5173. Use a background tool and leave it running so the user can see their app.",
  "If the dev server cannot start because dependencies are missing, install them and retry in the same turn; do not ask the user to install them.",
  `For the Vite template, run npm run dev > ${terminalLog} 2>&1 in the background. For any other dev server, redirect its stdout and stderr to that same path so the user can see the live terminal output.`,
  "Do not commit or push merely because you finished replying. Use git as an ordinary tool when appropriate.",
].join(" ");

async function openClaude() {
  if (socket?.readyState === WebSocket.OPEN) return;
  const env = {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    CLAUDE_CONFIG_DIR: `${root}/claude`,
    CLAUDE_CODE_OAUTH_TOKEN: token,
  };
  const sessionFile = `${root}/session`;
  const saved = await Bun.file(sessionFile).text().catch(() => null);
  const args = [
    "bun", "/opt/doable/bridge/stdio-ws-bridge.ts", "--cwd", cwd,
    "--token-file", socketTokenFile, "--harness", "claude", "--",
    "--permission-mode", "bypassPermissions", "--append-system-prompt", instructions,
    ...(saved ? ["--resume", saved] : []),
  ];
  if (!bridge) {
    bridge = spawn(args[0], args.slice(1), { env, stdio: "ignore" });
    bridge.once("error", () => { bridge = undefined; });
    bridge.once("exit", () => { bridge = undefined; });
  }
  for (let i = 0; i < 40; i++) {
    const ws = new WebSocket("ws://127.0.0.1:4500", { headers: { Authorization: `Bearer ${socketToken}` } });
    const ready = await new Promise((resolve) => {
      ws.addEventListener("open", () => resolve(true), { once: true });
      ws.addEventListener("error", () => resolve(false), { once: true });
    });
    if (!ready) { await Bun.sleep(100); continue; }
    socket = ws;
    ws.addEventListener("message", ({ data }) => {
      void serial(async () => {
        const line = String(data);
        if (Buffer.byteLength(line) > 256 * 1024) return;
        const frame = JSON.parse(line);
        if (frame.type === "system" && frame.subtype === "init" && typeof frame.session_id === "string") {
          await Bun.write(sessionFile, frame.session_id);
        }
        if (frame.type.startsWith("doable.")) return;
        await record("frame", frame);
        if (frame.type === "result") {
          await record("end", { failed: frame.is_error === true });
          active = false;
          if (queued) {
            const next = queued;
            queued = null;
            await record("queue", null);
            await sendMessage(next);
          }
        }
      }).catch(() => console.error("Could not persist Claude frame"));
    });
    ws.addEventListener("close", () => {
      if (socket !== ws) return;
      socket = undefined;
      void serial(async () => {
        if (!active) return;
        await record("end", { error: "Claude disconnected. The message was not replayed." });
        active = false;
      });
    });
    ws.send(JSON.stringify({ type: "doable.attach" }));
    return;
  }
  throw new Error("Could not connect to Claude");
}

async function sendMessage(prompt) {
  await openClaude();
  await record("message", { prompt });
  active = true;
  socket.send(JSON.stringify({
    type: "user",
    message: { role: "user", content: [{ type: "text", text: prompt }] },
    session_id: "x",
    parent_tool_use_id: null,
  }));
}

Bun.serve({
  port: 8080,
  hostname: "0.0.0.0",
  idleTimeout: 0,
  maxRequestBodySize: 32 * 1024,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/ping") return new Response("ok");
    if (request.headers.get("authorization") !== `Bearer ${authority}`) return new Response(null, { status: 401 });
    if (url.pathname === "/events" && request.method === "GET") {
      const after = Number(url.searchParams.get("after") ?? 0);
      if (!Number.isSafeInteger(after) || after < 0) return new Response(null, { status: 400 });
      const encoder = new TextEncoder();
      let listener;
      let cancelled = false;
      const stream = new ReadableStream({
        start(controller) {
          const send = (line) => {
            if (!cancelled) controller.enqueue(encoder.encode(`data: ${line}\n\n`));
          };
          void serial(async () => {
            for await (const event of history()) if (event.index > after) send(JSON.stringify(event));
            if (!cancelled) {
              controller.enqueue(encoder.encode("event: ready\ndata: {}\n\n"));
              listener = send;
              listeners.add(send);
            }
          }).catch((error) => { if (!cancelled) controller.error(error); });
        },
        cancel() { cancelled = true; listeners.delete(listener); },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
    }
    if (url.pathname === "/files" && request.method === "GET") {
      const path = url.searchParams.get("path") ?? "";
      try {
        if (url.searchParams.has("tree")) return Response.json(await listProjectTree(cwd));
        return Response.json(await inspectProject(cwd, url.searchParams.has("read") ? "read" : "list", path));
      }
      catch { return new Response(null, { status: 404 }); }
    }
    if (url.pathname === "/changes" && request.method === "GET") {
      try {
        const { stdout } = await runGit({}, ["rev-parse", "--verify", "HEAD"]);
        const head = stdout.trim();
        const tree = await captureTree(runGit, cwd, root, gitEnv);
        return Response.json({ head, tree, ...await turnChanges(runGit, head, tree) });
      } catch {
        return new Response(null, { status: 503 });
      }
    }
    if (url.pathname === "/preview" && request.method === "GET") {
      const response = await fetch("http://127.0.0.1:5173/", {
        signal: AbortSignal.timeout(1000), redirect: "manual",
      }).catch(() => null);
      await response?.body?.cancel();
      return Response.json({ running: response !== null });
    }
    if (url.pathname === "/terminal" && request.method === "GET") {
      try {
        const { output, truncated } = await readTerminalTail(terminalLog);
        const redacted = stripVTControlCharacters(output)
          .replaceAll(token, "[redacted]")
          .replaceAll(authority, "[redacted]")
          .replaceAll(socketToken, "[redacted]");
        return Response.json({ output: redacted, truncated });
      } catch {
        return new Response(null, { status: 503 });
      }
    }
    if (url.pathname !== "/messages" || request.method !== "POST") return new Response(null, { status: 404 });
    const input = await request.json().catch(() => null);
    return serial(async () => {
      if (input?.action === "stop" && active) {
        if (!socket || socket.readyState !== WebSocket.OPEN) return new Response(null, { status: 409 });
        socket.send(JSON.stringify({ type: "control_request", request_id: crypto.randomUUID(), request: { subtype: "interrupt" } }));
      } else if (input?.action === "remove" && queued) {
        queued = null;
        await record("queue", null);
      } else if (["send", "edit"].includes(input?.action) && typeof input.prompt === "string" && input.prompt.trim() && Buffer.byteLength(input.prompt) <= 16_000) {
        if (input.action === "edit" ? !queued : !!queued) return new Response(null, { status: 409 });
        if (active || input.action === "edit") {
          queued = input.prompt.trim();
          await record("queue", queued);
        } else await sendMessage(input.prompt.trim());
      } else return new Response(null, { status: 400 });
      return new Response(null, { status: 204 });
    });
  },
});
