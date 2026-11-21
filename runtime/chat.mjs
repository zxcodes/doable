import { execFile, spawn } from "node:child_process";
import { constants, createReadStream } from "node:fs";
import { appendFile, cp, mkdir, open, readFile, readdir, symlink, unlink, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { promisify, stripVTControlCharacters } from "node:util";

import { openCodex } from "./codex.mjs";
import { captureTree, inspectProject, listProjectTree, readTerminalTail, turnChanges } from "./workbench.mjs";

// Local, allowlisted operator only. The web server is the sole caller. Browser
// previews use a different port; this service never forwards arbitrary URLs.
const root = "/mnt/workspace/chat";
const cwd = `${root}/app`;
const journal = `${root}/events.jsonl`;
const socketTokenFile = `${root}/bridge-token`;
const terminalLog = `${root}/preview.log`;
const startup = Date.now();
console.info("[doable] runtime startup");
const token = (process.env.CLAUDE_CODE_OAUTH_TOKEN ?? await readFile("/run/secrets/doable-claude-token", "utf8")).trim();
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
  const seed = Date.now();
  console.info("[doable] workspace seed started");
  await cp("/opt/doable/chat-template", cwd, { recursive: true, verbatimSymlinks: true });
  await symlink("/opt/doable/starter/node_modules", `${cwd}/node_modules`);
  await runGit({}, ["init", "-q", "-b", "main"]);
  await runGit({}, ["config", "user.name", "Doable"]);
  await runGit({}, ["config", "user.email", "doable@localhost"]);
  await runGit({}, ["add", "--all"]);
  await runGit({}, ["commit", "-qm", "Start from the Doable template"]);
  console.info(`[doable] workspace seed complete (${Date.now() - seed}ms)`);
}
const socketToken = crypto.randomUUID();
await writeFile(socketTokenFile, socketToken, { mode: 0o600 });

let active = false;
let queued = null;
// Model and effort switch only between turns.
let queuedChoice = {};
let bridgeChoice = {};
let last = 0;
let socket;
let bridge;
let githubToken;
let bridgeGithubToken;
let codexTurn;
let codexAuth;
const accessTokens = new Set();
let turnStatus = "not-started";
let quotaRejected = false;
const limitWindows = new Map();
let tail = Promise.resolve();
const listeners = new Set();
const idleMs = Number(process.env.DOABLE_IDLE_MS);
let lastUse = Date.now();
let requests = 0;
if (Number.isSafeInteger(idleMs) && idleMs > 0) {
  setInterval(() => {
    if (!active && queued === null && listeners.size === 0 && requests === 0 && Date.now() - lastUse >= idleMs)
      process.exit(0);
  }, Math.min(idleMs, 10_000)).unref();
}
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

function observeLimit(frame) {
  if (frame.type === "result" && frame.api_error_status === 429) quotaRejected = true;
  if (frame.type !== "rate_limit_event") return;
  const info = frame.rate_limit_info;
  if (info?.status !== "rejected" || info.isUsingOverage) return;
  const reset = info.resetsAt;
  if (!Number.isInteger(reset) || reset <= 0 || reset > 253402300799) return;
  quotaRejected = true;
  limitWindows.set(info.rateLimitType ?? "unknown", reset * 1000);
}

function finishTurn(data) {
  active = false;
  // Older restart records have both an error and a stopped flag.
  turnStatus = data.error ? "failed" : data.stopped ? "stopped" : data.failed && !quotaRejected ? "failed" : "ready";
  quotaRejected = false;
}

for await (const event of history()) {
  last = event.index;
  if (event.kind === "message") active = true;
  if (event.kind === "queue") {
    queued = event.data;
    queuedChoice = choiceOf(event.choice);
  }
  if (event.kind === "frame") observeLimit(event.data);
  if (event.kind === "end") finishTurn(event.data);
}
function choiceOf(input) {
  const model = typeof input?.model === "string" && /^[a-z0-9][\w.[\]-]{0,255}$/iu.test(input.model) ? input.model : undefined;
  const effort = model && typeof input.effort === "string" && /^[a-z]{1,100}$/u.test(input.effort) ? input.effort : undefined;
  const choice = { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  if (input?.agent === "codex") choice.agent = "codex";
  if (typeof input?.attachmentText === "string" && Array.isArray(input.attachments)) {
    choice.attachmentText = input.attachmentText;
    choice.attachments = input.attachments;
  }
  return choice;
}
const sameChoice = (a, b) => a.model === b.model && a.effort === b.effort;
const uuidPath = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const attachmentPath = new RegExp(`^/attachments/(${uuidPath})/(${uuidPath}\\.[a-z0-9]{1,12})$`, "u");
async function receiveAttachment(request, item, file) {
  const flags = constants.O_DIRECTORY | constants.O_NOFOLLOW;
  const chat = await open(root, flags);
  try {
    const base = `/proc/self/fd/${chat.fd}/attachments`;
    await mkdir(base, { recursive: true, mode: 0o700 });
    const parent = await open(base, flags);
    try {
      const directory = `/proc/self/fd/${parent.fd}/${item}`;
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const child = await open(directory, flags);
      try {
        const path = `/proc/self/fd/${child.fd}/${file}`;
        const handle = await open(path, "wx", 0o600);
        try {
          await pipeline(request.body ?? new Blob().stream(), handle.createWriteStream());
        } catch (error) {
          await unlink(path).catch(() => undefined);
          throw error;
        }
      } finally { await child.close(); }
    } finally { await parent.close(); }
  } finally { await chat.close(); }
  return new Response(null, { status: 204 });
}
function redact(text) {
  for (const accessToken of accessTokens) text = text.replaceAll(accessToken, "[redacted]");
  return text.replaceAll(token, "[redacted]")
    .replaceAll(authority, "[redacted]")
    .replaceAll(socketToken, "[redacted]")
    .replace(/(?:gh[opusr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/gu, "[redacted]");
}
async function record(kind, data, choice) {
  const text = redact(JSON.stringify({ index: last + 1, at: new Date().toISOString(), kind, data, choice }));
  await appendFile(journal, `${text}\n`, { mode: 0o600 });
  last++;
  for (const send of listeners) send(text);
}
if (active) {
  const outcome = { error: "The sandbox stopped while the agent was working." };
  await record("end", outcome);
  finishTurn(outcome);
}

const instructions = [
  "You are in the Doable app workspace. Use your normal tools to inspect, edit, run installs and run tests.",
  "Dependencies and services are agent-managed, including after a sandbox restart. Prepare them only when the user's request needs them.",
  "When the request needs a web preview, check that the dev server responds on http://127.0.0.1:5173/. If it does not, start it on 0.0.0.0 with strict port 5173. Run the foreground command as a background task and leave it running. Verify it responds before telling the user to open the Preview tab.",
  "If the dev server cannot start because dependencies are missing, install them and retry in the same turn; do not ask the user to install them.",
  `For the Vite template, run npm run dev > ${terminalLog} 2>&1 in the background. For any other dev server, redirect its stdout and stderr to that same path so the user can see the live terminal output.`,
  "Commit or push only when asked. If the user authorizes creating a public GitHub repository and there is no remote, use gh repo create NAME --public --source=. --remote=origin --push. For an existing GitHub remote, use git push when asked. The sandbox can only publish to public repositories. Use GH_TOKEN through gh or Git; never print it, write it to disk, or put it in a URL.",
].join(" ");

async function endTurn(outcome) {
  await record("end", outcome);
  finishTurn(outcome);
  if (queued !== null && !outcome.error) {
    const next = queued;
    queued = null;
    await record("queue", null);
    try {
      await sendMessage(next, queuedChoice);
    } catch {
      await record("message", { prompt: next, model: queuedChoice.model, effort: queuedChoice.effort, attachments: queuedChoice.attachments });
      const failure = { error: "Could not start the queued message. It was not replayed." };
      await record("end", failure);
      finishTurn(failure);
    }
  }
}

async function openClaude(choice) {
  // Only rotate between turns. The replacement resumes the persisted Claude session.
  if (bridge && (bridgeGithubToken !== githubToken || !sameChoice(bridgeChoice, choice))) {
    socket = undefined;
    const exited = new Promise((resolve) => bridge.once("exit", resolve));
    bridge.kill();
    await exited;
  }
  if (socket?.readyState === WebSocket.OPEN) return;
  const env = {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    CLAUDE_CONFIG_DIR: `${root}/claude`,
    CLAUDE_CODE_OAUTH_TOKEN: token,
    ...(githubToken ? { GH_TOKEN: githubToken } : {}),
  };
  const sessionFile = `${root}/session`;
  const saved = await Bun.file(sessionFile).text().catch(() => null);
  const args = [
    "bun", "/opt/doable/bridge/stdio-ws-bridge.ts", "--cwd", cwd,
    "--token-file", socketTokenFile, "--harness", "claude", "--",
    "--permission-mode", "bypassPermissions", "--append-system-prompt", instructions,
    ...(choice.model ? ["--model", choice.model] : []),
    ...(choice.effort ? ["--effort", choice.effort] : []),
    ...(saved ? ["--resume", saved] : []),
  ];
  if (!bridge) {
    bridgeGithubToken = githubToken;
    bridgeChoice = choice;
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
        observeLimit(frame);
        if (frame.type === "result") {
          const stopped = ["aborted_streaming", "aborted_tools"].includes(frame.terminal_reason);
          const failed = frame.is_error === true;
          const outcome = { failed, ...(stopped ? { stopped } : {}) };
          await endTurn(outcome);
        }
      }).catch(() => console.error("Could not persist Claude frame"));
    });
    ws.addEventListener("close", () => {
      if (socket !== ws) return;
      socket = undefined;
      void serial(async () => {
        if (!active) return;
        const outcome = { error: "Claude disconnected. The message was not replayed." };
        await record("end", outcome);
        finishTurn(outcome);
      });
    });
    ws.send(JSON.stringify({ type: "doable.attach" }));
    return;
  }
  throw new Error("Could not connect to Claude");
}

async function sendMessage(prompt, choice) {
  const { attachmentText, agent, ...metadata } = choice;
  const text = prompt + (attachmentText ?? "");
  if (agent === "codex") {
    if (!codexAuth) throw new Error("ChatGPT is not connected");
    const sessionFile = `${root}/codex-session`;
    codexTurn = await openCodex({
      cwd, home: `${root}/codex`, instructions, auth: codexAuth, githubToken,
      session: await Bun.file(sessionFile).text().catch(() => null),
      onFrame: (frame) => { void serial(() => record("frame", frame)).catch(() => console.error("Could not persist Codex frame")); },
      onEnd: (outcome) => {
        void serial(async () => {
          codexTurn = undefined;
          await endTurn(outcome);
        }).catch(() => console.error("Could not finish Codex turn"));
      },
    });
    try {
      await Bun.write(sessionFile, codexTurn.threadId);
      await record("message", { prompt, ...metadata });
    } catch (error) {
      codexTurn.close();
      codexTurn = undefined;
      throw error;
    }
    active = true;
    codexTurn.start(text, choice);
    return;
  }
  await openClaude(choice);
  await record("message", { prompt, ...metadata });
  active = true;
  socket.send(JSON.stringify({
    type: "user",
    message: { role: "user", content: [{ type: "text", text }] },
    session_id: "x",
    parent_tool_use_id: null,
  }));
}

async function previewRunning() {
  const response = await fetch("http://127.0.0.1:5173/", {
    signal: AbortSignal.timeout(1000), redirect: "manual",
  }).catch(() => null);
  await response?.body?.cancel();
  return response !== null;
}

const runtimeServer = Bun.serve({
  port: 8080,
  hostname: "0.0.0.0",
  idleTimeout: 0,
  maxRequestBodySize: 50 * 1024 * 1024,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/ping") return new Response("ok");
    if (request.headers.get("authorization") !== `Bearer ${authority}`) return new Response(null, { status: 401 });
    if (url.pathname !== "/status") lastUse = Date.now();
    if (url.pathname === "/preview-lease" && request.method === "POST") return new Response(null, { status: 204 });
    const attachment = attachmentPath.exec(url.pathname);
    if (attachment && request.method === "PUT") {
      requests++;
      return receiveAttachment(request, attachment[1], attachment[2])
        .catch(() => new Response(null, { status: 503 }))
        .finally(() => { requests--; lastUse = Date.now(); });
    }
    if (request.method === "POST" && Number(request.headers.get("content-length")) > 64 * 1024)
      return new Response(null, { status: 413 });
    if (url.pathname === "/github" && request.method === "POST") {
      const input = await request.json().catch(() => null);
      if (typeof input?.token !== "string" || !/^(?:gh[opusr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})$/u.test(input.token)) {
        return new Response(null, { status: 400 });
      }
      return serial(() => {
        githubToken = input.token;
        return new Response(null, { status: 204 });
      });
    }
    if (url.pathname === "/status" && request.method === "GET") {
      const [head, origin] = await Promise.all([
        runGit({}, ["rev-parse", "--verify", "HEAD"]).then(({ stdout }) => stdout.trim()).catch(() => null),
        runGit({}, ["config", "--get", "remote.origin.url"]).then(({ stdout }) => stdout.trim()).catch(() => ""),
      ]);
      const remote = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/u.exec(origin);
      const until = Math.max(0, ...limitWindows.values());
      const limit = until > Date.now() ? { until: new Date(until).toISOString(), resumeAtReset: false } : null;
      return Response.json({
        status: active ? "working" : limit ? "limited" : turnStatus,
        limit,
        repository: remote?.[1] ?? null,
        head: head && /^[a-f0-9]{40}$/u.test(head) ? head : null,
      });
    }
    if (url.pathname === "/events" && request.method === "GET") {
      const after = Number(url.searchParams.get("after") ?? 0);
      if (!Number.isSafeInteger(after) || after < 0) return new Response(null, { status: 400 });
      const encoder = new TextEncoder();
      let listener;
      let heartbeat;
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
              heartbeat = setInterval(() => controller.enqueue(encoder.encode(": keepalive\n\n")), 15_000);
            }
          }).catch((error) => { if (!cancelled) controller.error(error); });
        },
        cancel() {
          cancelled = true;
          clearInterval(heartbeat);
          listeners.delete(listener);
          lastUse = Date.now();
        },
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
      return Response.json({ running: await previewRunning() });
    }
    if (url.pathname === "/terminal" && request.method === "GET") {
      try {
        const { output, truncated } = await readTerminalTail(terminalLog);
        return Response.json({ output: redact(stripVTControlCharacters(output)), truncated });
      } catch {
        return new Response(null, { status: 503 });
      }
    }
    if (url.pathname !== "/messages" || request.method !== "POST") return new Response(null, { status: 404 });
    const input = await request.json().catch(() => null);
    return serial(async () => {
      if (input?.action === "stop" && active) {
        if (codexTurn) codexTurn.interrupt();
        else {
          if (!socket || socket.readyState !== WebSocket.OPEN) return new Response(null, { status: 409 });
          socket.send(JSON.stringify({ type: "control_request", request_id: crypto.randomUUID(), request: { subtype: "interrupt" } }));
        }
      } else if (input?.action === "remove" && queued !== null) {
        queued = null;
        await record("queue", null);
      } else if (["send", "edit"].includes(input?.action) && typeof input.prompt === "string" && (input.prompt.trim() || input.attachmentText) && Buffer.byteLength(input.prompt) <= 16_000) {
        if (input.action === "edit" ? queued === null : queued !== null) return new Response(null, { status: 409 });
        const choice = choiceOf(input);
        if ((input.model !== undefined && !choice.model) || (input.effort !== undefined && !choice.effort)) {
          return new Response(null, { status: 400 });
        }
        if (choice.agent === "codex") {
          const { accessToken, chatgptAccountId } = input.codex ?? {};
          if (typeof accessToken !== "string" || !accessToken || accessToken.length > 16_384 ||
              typeof chatgptAccountId !== "string" || !chatgptAccountId || chatgptAccountId.length > 256)
            return new Response(null, { status: 400 });
          accessTokens.add(accessToken);
          codexAuth = { accessToken, chatgptAccountId };
        }
        if (active || input.action === "edit") {
          queued = input.prompt.trim();
          queuedChoice = choice;
          await record("queue", queued, choice);
        } else await sendMessage(input.prompt.trim(), choice);
      } else return new Response(null, { status: 400 });
      return new Response(null, { status: 204 });
    });
  },
});
console.info(`[doable] listening on ${runtimeServer.port} (${Date.now() - startup}ms)`);
