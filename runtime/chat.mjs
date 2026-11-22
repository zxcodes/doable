import { execFile, spawn } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { appendFile, cp, mkdir, open, readFile, readdir, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { promisify, stripVTControlCharacters } from "node:util";

import { claudeAccessOf, claudeAuthFailed, claudeRefused, tokenFingerprint } from "./claude-auth.mjs";
import { openCodex } from "./codex.mjs";
import { compactFrame } from "./frames.mjs";
import { readJournal, repairJournal } from "./journal.mjs";
import { previewRecord, previewTail, readLogFrom, scanPreviewLog } from "./preview-errors.mjs";
import { retire } from "./retire.mjs";
import { captureTree, inspectProject, listProjectTree, readTerminalTail, turnChanges } from "./workbench.mjs";

// Local, allowlisted operator only. The web server is the sole caller. Browser
// previews use a different port; this service never forwards arbitrary URLs.
// The root and port are fixed in the image; runtime tests point them at a temporary sandbox.
const root = process.env.DOABLE_CHAT_ROOT ?? "/mnt/workspace/chat";
const runtimePort = Number(process.env.DOABLE_RUNTIME_PORT ?? 8080);
const cwd = `${root}/app`;
const journal = `${root}/events.jsonl`;
const socketTokenFile = `${root}/bridge-token`;
const terminalLog = `${root}/preview.log`;
const exposedAppFile = `${root}/exposed-app.json`;
const bridgeScript = process.env.DOABLE_BRIDGE_SCRIPT ?? "/opt/doable/bridge/stdio-ws-bridge.ts";
const bridgePort = Number(process.env.DOABLE_BRIDGE_PORT ?? 4500);
const startup = Date.now();
console.info("[doable] runtime startup");
const token = (process.env.CLAUDE_CODE_OAUTH_TOKEN ?? await readFile("/run/secrets/doable-claude-token", "utf8")).trim();
if (!/^sk-ant-oat01-[\w-]+$/u.test(token)) throw new Error("Claude subscription not connected");
const authority = process.env.DOABLE_CHAT_AUTHORITY;
if (!authority || authority.length < 32) throw new Error("Missing local chat authority");
// Bearer checks compare fixed-length digests in constant time.
const digest = (value) => createHash("sha256").update(value ?? "").digest();
const sameSecret = (given, expected) => timingSafeEqual(digest(given), expected);
const authorityBearer = digest(`Bearer ${authority}`);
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
// Claude and Codex reach /mcp with this per-boot token only. The runtime bearer never enters
// their argv or environment, so tools cannot drive /messages, /events or /github with it.
const mcpToken = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
const mcpBearer = digest(`Bearer ${mcpToken}`);
const mcpUrl = `http://127.0.0.1:${runtimePort}/mcp`;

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
// The owner's Claude token the web supplied (in memory only), and the one the running Claude
// process holds; neither set means the server token.
let ownerClaudeToken;
let bridgeClaudeToken;
// The last owner token Claude refused, by digest, for the web to mark in Connections.
let claudeRejected = null;
// The last ChatGPT access token Codex refused mid-turn, by digest, for the web to refresh.
let codexRejected = null;
// Claude prompts wait while this is set: until the web first says which token to use (after a
// boot), and while the owner's token is refused (never retried on the server token).
let claudeHold = "unknown";
// Every credential the web handed over, redacted wherever the token is.
const suppliedSecrets = new Set();
let turnStatus = "not-started";
let quotaRejected = false;
const limitWindows = new Map();
let tail = Promise.resolve();
const listeners = new Set();
const idleMs = Number(process.env.DOABLE_IDLE_MS);
// A speculative (warm) sandbox nobody claimed has an empty journal; it never waits the full idle.
const unclaimedIdleMs = 10 * 60_000;
// Chat use (every authorized request except status, retire and preview leases) is what the web
// weighs when it retires a sandbox. An open preview only keeps the idle exit away.
let lastUse = Date.now();
let lastPreviewLease = 0;
// When the journal last grew (or boot): a turn that stays silent this long looks hung.
let lastRecordAt = Date.now();
let requests = 0;
// Set once the web retired this sandbox to free its slot; it exits moments later.
let retiring = false;
if (Number.isSafeInteger(idleMs) && idleMs > 0) {
  setInterval(() => {
    const limit = last === 0 ? Math.min(idleMs, unclaimedIdleMs) : idleMs;
    const used = Math.max(lastUse, lastPreviewLease);
    if (!active && queued === null && listeners.size === 0 && requests === 0 && Date.now() - used >= limit)
      process.exit(0);
  }, Math.min(idleMs, 10_000)).unref();
}
function serial(work) {
  const next = tail.then(work);
  tail = next.catch(() => undefined);
  return next;
}

let reportedTornLine = false;
const history = () => readJournal(journal, () => {
  if (reportedTornLine) return;
  reportedTornLine = true;
  console.error("[doable] skipped an unreadable journal line");
});
// A crash mid-append leaves a torn final line; end it so the next record is readable.
if (await repairJournal(journal)) console.error("[doable] ended a torn journal line");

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

let previewUsed = false;
// The dev-server error the journal shows (its summary), and what the preview log says now.
// `burst` is the unsettled scan of the newest lines (preview-errors.mjs).
const previewIssue = {
  recorded: null, pending: null, burst: undefined, exited: null, changedAt: 0, offset: 0, carry: "",
};
for await (const event of history()) {
  last = event.index;
  if (event.kind === "exposed-app") previewUsed = true;
  if (event.kind === "preview-error") previewIssue.recorded = event.data.summary;
  if (event.kind === "preview-error-cleared") previewIssue.recorded = null;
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
  for (const secret of suppliedSecrets) text = text.replaceAll(secret, "[redacted]");
  return text.replaceAll(token, "[redacted]")
    .replaceAll(authority, "[redacted]")
    .replaceAll(socketToken, "[redacted]")
    .replaceAll(mcpToken, "[redacted]")
    .replace(/(?:gh[opusr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/gu, "[redacted]");
}
async function record(kind, data, choice) {
  const text = redact(JSON.stringify({ index: last + 1, at: new Date().toISOString(), kind, data, choice }));
  await appendFile(journal, `${text}\n`, { mode: 0o600 });
  last++;
  lastRecordAt = Date.now();
  for (const send of listeners) send(text);
}
// A recorded error stays current after a restart until the log shows the app recovered.
previewIssue.pending = previewIssue.recorded;
previewIssue.offset = (await stat(terminalLog).catch(() => null))?.size ?? 0;
if (active) {
  const outcome = { error: "The sandbox stopped while the agent was working." };
  await record("end", outcome);
  finishTurn(outcome);
}

const commonInstructions = [
  "You are in the Doable app workspace. Use your normal tools to inspect, edit, run installs and run tests.",
  "Dependencies and services are agent-managed, including after a sandbox restart. Prepare them only when the user's request needs them.",
  "If the dev server cannot start because dependencies are missing, install them and retry in the same turn; do not ask the user to install them.",
  "Commit or push only when asked. If the user authorizes creating a public GitHub repository and there is no remote, use gh repo create NAME --public --source=. --remote=origin --push. For an existing GitHub remote, use git push when asked. The sandbox can only publish to public repositories. Use GH_TOKEN through gh or Git; never print it, write it to disk, or put it in a URL.",
  // Codex's command tools end with its turn (app-server runs per turn); Claude's background tasks
  // end when its process is replaced. A detached session outlives both, until the sandbox sleeps.
  `Start any long-lived process other than the expose_app dev server (a database, a worker, a watcher) detached in its own session so it outlives this turn, with its output in a log outside the app folder: setsid COMMAND > ${root}/NAME.log 2>&1 < /dev/null &. Such a process stops when the sandbox sleeps; say so when it matters.`,
];
// Both agents reach expose_app on the runtime's /mcp, and both name it mcp__doable__expose_app:
// Claude's MCP tool name, and Codex's mcp__<server> namespace with the expose_app tool.
const previewInstructions = (fallback) => [
  `When the request needs a web preview, call mcp__doable__expose_app (the doable MCP server's expose_app tool) with the foreground dev-server command, a short name and port 5173; for the Vite template the command is npm run dev. It starts or reuses the server, which must bind 0.0.0.0 on strict port 5173, writes its output to ${terminalLog} for the Terminal tab, and adds an Open Preview card to this turn. Do not start the dev server yourself, and do not link 127.0.0.1 or localhost URLs; tell the user to open the Preview card.`,
  "Only an app registered with expose_app restarts after the sandbox sleeps; a server started any other way stops. Never put credentials in its command.",
  `If mcp__doable__expose_app is unavailable, start the dev server yourself on 0.0.0.0 with strict port 5173 ${fallback} with its output redirected to ${terminalLog}, check that it responds, and tell the user to open the Preview tab and that this server stops when the sandbox sleeps.`,
];
const instructions = [...commonInstructions, ...previewInstructions("as a background task")].join(" ");
// Codex's command tools end with the turn, so its fallback detaches the server to outlive it.
const codexInstructions = [
  ...commonInstructions,
  ...previewInstructions(`in its own session so it outlives this turn (for the Vite template: setsid npm run dev > ${terminalLog} 2>&1 < /dev/null &)`),
].join(" ");

async function endTurn(outcome) {
  await record("end", outcome);
  finishTurn(outcome);
  await sendQueued();
}

// As in Doable, queued input continues whenever the agent is idle and nobody is holding it:
// after a turn ends for any reason, and after boot recovery. Nothing else drains the queue.
async function sendQueued() {
  if (queued === null || active) {
    heldSince = undefined;
    return;
  }
  // Agent access lives in memory only, so after a restart a queued prompt waits for the web to
  // supply it again (it does when the event stream opens) rather than failing; a Claude prompt
  // also waits while the owner's token is refused.
  if (heldAgent()) {
    heldSince ??= Date.now();
    return;
  }
  heldSince = undefined;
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

/** The agent whose access the queued prompt waits for, or null when it can be sent. */
function heldAgent() {
  if (queuedChoice.agent === "codex") return codexAuth ? null : "codex";
  return claudeHold ? "claude" : null;
}

// A held prompt keeps the sandbox awake and unretirable, so it waits a bounded time: with no
// access by then it fails visibly, like any queued prompt that could not start.
let heldSince;
const holdMs = Number(process.env.DOABLE_QUEUE_HOLD_MS ?? 10 * 60_000);
const heldFailures = {
  codex: "Could not send the queued message: reconnect Codex in Connections.",
  claude: "Could not send the queued message: reconnect Claude Code in Connections.",
};
async function dropHeldPrompt() {
  const agent = queued === null || active ? null : heldAgent();
  if (!agent) {
    heldSince = undefined;
    return;
  }
  if (heldSince === undefined || Date.now() - heldSince < holdMs) return;
  // The web never said which Claude token to use after a boot: the server token it is.
  if (agent === "claude" && claudeHold === "unknown") {
    claudeHold = false;
    await sendQueued();
    return;
  }
  const prompt = queued;
  queued = null;
  heldSince = undefined;
  await record("queue", null);
  await record("message", { prompt, model: queuedChoice.model, effort: queuedChoice.effort, attachments: queuedChoice.attachments });
  const failure = { error: heldFailures[agent] };
  await record("end", failure);
  finishTurn(failure);
}
setInterval(() => {
  if (heldSince === undefined || Date.now() - heldSince < holdMs) return;
  void serial(dropHeldPrompt).catch(() => console.error("Could not drop the held queued message"));
}, Math.max(100, Math.min(holdMs, 30_000))).unref();

// Sockets of a Claude process this runtime replaced or stopped: their remaining frames say nothing
// about the turn. A socket that merely closed still delivers the frames it already received.
const retiredSockets = new WeakSet();
async function stopClaude() {
  if (socket) retiredSockets.add(socket);
  socket = undefined;
  if (!bridge) return;
  const exited = new Promise((resolve) => bridge.once("exit", resolve));
  bridge.kill();
  await exited;
}

async function openClaude(choice) {
  // Only rotate between turns. The replacement resumes the persisted Claude session.
  if (bridge && (bridgeGithubToken !== githubToken || bridgeClaudeToken !== ownerClaudeToken ||
      !sameChoice(bridgeChoice, choice))) await stopClaude();
  if (socket?.readyState === WebSocket.OPEN) return;
  const env = {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    CLAUDE_CONFIG_DIR: `${root}/claude`,
    CLAUDE_CODE_OAUTH_TOKEN: ownerClaudeToken ?? token,
    ...(githubToken ? { GH_TOKEN: githubToken } : {}),
  };
  const sessionFile = `${root}/session`;
  const saved = await Bun.file(sessionFile).text().catch(() => null);
  const args = [
    "bun", bridgeScript, "--port", String(bridgePort), "--cwd", cwd,
    "--token-file", socketTokenFile, "--harness", "claude", "--",
    "--permission-mode", "bypassPermissions",
    "--append-system-prompt", instructions,
    "--strict-mcp-config", "--mcp-config", JSON.stringify({ mcpServers: { doable: {
      type: "http", url: mcpUrl, headers: { Authorization: `Bearer ${mcpToken}` },
    } } }),
    ...(choice.model ? ["--model", choice.model] : []),
    ...(choice.effort ? ["--effort", choice.effort] : []),
    ...(saved ? ["--resume", saved] : []),
  ];
  if (!bridge) {
    bridgeGithubToken = githubToken;
    bridgeClaudeToken = ownerClaudeToken;
    bridgeChoice = choice;
    bridge = spawn(args[0], args.slice(1), { env, stdio: "ignore" });
    bridge.once("error", () => { bridge = undefined; });
    bridge.once("exit", () => { bridge = undefined; });
  }
  for (let i = 0; i < 40; i++) {
    const ws = new WebSocket(`ws://127.0.0.1:${bridgePort}`, { headers: { Authorization: `Bearer ${socketToken}` } });
    const ready = await new Promise((resolve) => {
      ws.addEventListener("open", () => resolve(true), { once: true });
      ws.addEventListener("error", () => resolve(false), { once: true });
    });
    if (!ready) { await Bun.sleep(100); continue; }
    socket = ws;
    ws.addEventListener("message", ({ data }) => {
      void serial(async () => {
        if (retiredSockets.has(ws)) return;
        const line = String(data);
        const frame = compactFrame(JSON.parse(line), Buffer.byteLength(line));
        if (!frame) return;
        if (frame.type === "system" && frame.subtype === "init" && typeof frame.session_id === "string") {
          await Bun.write(sessionFile, frame.session_id);
        }
        if (frame.type.startsWith("doable.")) return;
        await record("frame", frame);
        observeLimit(frame);
        // Claude refused the owner's token. Its CLI would retry for minutes; end the turn now,
        // and never retry it on the server token.
        if (active && bridgeClaudeToken && claudeAuthFailed(frame)) {
          claudeRejected = { fingerprint: tokenFingerprint(bridgeClaudeToken), at: new Date().toISOString() };
          // A prompt queued behind this turn waits for a new token instead of being spent.
          claudeHold = "rejected";
          await stopClaude();
          await endTurn({ failed: true, error: claudeRefused });
          return;
        }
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
        await endTurn({ error: "Claude disconnected. The message was not replayed." });
      }).catch(() => console.error("Could not finish the disconnected turn"));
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
      cwd, home: `${root}/codex`, instructions: codexInstructions, auth: () => codexAuth, githubToken,
      mcp: { url: mcpUrl, token: mcpToken },
      session: await Bun.file(sessionFile).text().catch(() => null),
      onFrame: (frame) => {
        void serial(async () => {
          await record("frame", frame);
          observeLimit(frame);
        }).catch(() => console.error("Could not persist Codex frame"));
      },
      // ChatGPT refused this token mid-turn: the web refreshes or asks to reconnect (it reads
      // the digest from /status), and a queued Codex prompt waits for new access.
      onAuthRejected: (accessToken) => {
        if (!accessToken) return;
        codexRejected = { fingerprint: tokenFingerprint(accessToken), at: new Date().toISOString() };
        if (codexAuth?.accessToken === accessToken) codexAuth = undefined;
      },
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
      await previewTurnStarted();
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
  await previewTurnStarted();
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

// The exposed app is the one dev server the runtime owns: Doable's expose_app, trimmed to
// the single mapped preview port. Its saved command restarts after the sandbox sleeps.
const appPort = 5173;
let app = null;
const appEnv = { HOME: process.env.HOME, PATH: process.env.PATH, NODE_ENV: "development" };

function readTail(text) {
  return redact(stripVTControlCharacters(text)).trim().slice(-4000);
}

let appTail = Promise.resolve();
// Starts are serialized so a boot restore and an agent call never race for the port.
function startApp(command, logFlags = "w") {
  const next = appTail.then(() => launchApp(command, logFlags));
  appTail = next.catch(() => undefined);
  return next;
}

async function launchApp(command, logFlags) {
  if (app && app.exit === undefined) {
    if (app.command === command && (await previewRunning())) return null;
    app.stopping = true;
    try { process.kill(-app.process.pid, "SIGTERM"); } catch { /* already exited */ }
    await Promise.race([app.exited, Bun.sleep(5000)]);
  }
  if (await previewRunning()) return null;
  const log = await open(terminalLog, logFlags, 0o600);
  if (logFlags === "w") previewLogRewritten();
  const child = spawn("/bin/sh", ["-lc", command], {
    cwd, env: appEnv, detached: true, stdio: ["ignore", log.fd, log.fd],
  });
  await log.close();
  const current = { command, process: child, exit: undefined, exited: undefined, stopping: false };
  current.exited = new Promise((resolve) => {
    child.once("exit", (code, signal) => {
      current.exit = code ?? signal ?? "unknown";
      // Stopping it to start another is not a crash.
      if (!current.stopping && typeof code === "number" && code !== 0) previewExited(code);
      resolve();
    });
    child.once("error", (error) => { current.exit = error.message; resolve(); });
  });
  app = current;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    await Promise.race([current.exited, Bun.sleep(500)]);
    if (await previewRunning()) {
      previewRecovered();
      return null;
    }
    if (current.exit !== undefined) return `the command exited (${current.exit})`;
  }
  return "it did not respond within 30 seconds";
}

async function appFailure(reason) {
  const output = readTail(await readFile(terminalLog, "utf8").catch(() => ""));
  return [
    `App did not listen on port ${appPort}: ${reason}.`,
    "expose_app must own the server: run it in the foreground on 0.0.0.0 with a strict port, and stop any server you started yourself for this port before retrying.",
    ...(output ? [`Output:\n${output}`] : []),
  ].join("\n");
}

async function previewMcp(request) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (request.headers.has("origin")) return new Response(null, { status: 403 });
  const input = await request.json().catch(() => null);
  if (input?.jsonrpc !== "2.0") return new Response(null, { status: 400 });
  if (input.id === undefined) return new Response(null, { status: 202 });
  const reply = (result) => Response.json({ jsonrpc: "2.0", id: input.id, result });
  const result = (text, isError = false) => reply({ content: [{ type: "text", text }], isError });
  // Echo the client's protocol version: this tools-only server speaks every revision's subset.
  if (input.method === "initialize") return reply({
    protocolVersion: typeof input.params?.protocolVersion === "string" ? input.params.protocolVersion : "2025-06-18",
    serverInfo: { name: "doable", version: "1.0.0" }, capabilities: { tools: {} },
  });
  if (input.method === "ping") return reply({});
  if (input.method === "tools/list") return reply({ tools: [{
    name: "expose_app",
    description: `Start or reuse the web app's dev server and add an Open Preview card for it to this turn. Supply the foreground shell command and a short name; bind 0.0.0.0 on strict port ${appPort}, the only preview port. Its output goes to the Terminal tab. The saved command restarts after the sandbox sleeps, without restarting the agent. Repeating the same command reuses its process. Never put credentials in the command.`,
    inputSchema: { type: "object", properties: {
      port: { type: "integer", enum: [appPort] },
      name: { type: "string", minLength: 1, maxLength: 100 },
      command: { type: "string", minLength: 1, maxLength: 8000 },
    }, required: ["port", "name", "command"], additionalProperties: false },
  }] });
  if (input.method !== "tools/call" || input.params?.name !== "expose_app") {
    return Response.json({ jsonrpc: "2.0", id: input.id, error: { code: -32601, message: "Method not found" } });
  }
  const { port, name, command, ...extra } = input.params.arguments ?? {};
  if (port !== appPort || typeof name !== "string" || !name.trim() || name.length > 100 ||
      typeof command !== "string" || !command.trim() || command.length > 8000 || Object.keys(extra).length)
    return result(`Use port ${appPort}, a name of 1–100 characters and the foreground command.`, true);
  if (!active) return result("Expose an app during an active turn.", true);
  const failure = await startApp(command.trim());
  if (failure) return result(await appFailure(failure), true);
  return serial(async () => {
    if (!active) return result("Expose an app during an active turn.", true);
    await writeFile(exposedAppFile, JSON.stringify({ port, name: name.trim(), command: command.trim() }), { mode: 0o600 });
    await record("exposed-app", { port, title: name.trim() });
    return result(`${name.trim()} is running. Doable added an Open Preview card for it to this turn; tell the user to open it there instead of linking a localhost URL.`);
  });
}

// After a sleep, restart the app the owner last previewed. An agent npm install wrote through the
// node_modules symlink into the previous container's image layer, so reinstall when the lockfile
// no longer matches the image's starter before starting the server.
async function restoreApp() {
  const saved = await readFile(exposedAppFile, "utf8").then(JSON.parse).catch(() => null);
  const manifest = await readFile(`${cwd}/package.json`, "utf8").then(JSON.parse).catch(() => null);
  const logged = await Bun.file(terminalLog).exists();
  const command = typeof saved?.command === "string" && saved.command.trim()
    ? saved.command
    : typeof manifest?.scripts?.dev === "string" && (previewUsed || logged) ? "npm run dev" : null;
  if (!command || (await previewRunning())) return;
  const [lock, starter] = await Promise.all([
    readFile(`${cwd}/package-lock.json`, "utf8").catch(() => null),
    readFile("/opt/doable/chat-template/package-lock.json", "utf8").catch(() => null),
  ]);
  const reinstall = manifest !== null && lock !== starter;
  if (reinstall) {
    // Inside the start chain, so an expose_app call waits for the install.
    const installed = appTail.then(async () => {
      const log = await open(terminalLog, "w", 0o600);
      previewLogRewritten();
      const install = spawn("npm", ["install", "--no-audit", "--no-fund"], { cwd, env: appEnv, stdio: ["ignore", log.fd, log.fd] });
      await log.close();
      await new Promise((resolve) => { install.once("exit", resolve); install.once("error", resolve); });
    });
    appTail = installed.catch(() => undefined);
  }
  const failure = await startApp(command, reinstall ? "a" : "w");
  if (failure) console.error(`[doable] preview restart failed: ${failure}`);
  else console.info("[doable] preview restarted");
}

// "Fix it": dev-server errors from the preview log become journal records the stage shows.
function previewChanged() { previewIssue.changedAt = Date.now(); }
function previewLogRewritten() {
  previewIssue.offset = 0;
  previewIssue.carry = "";
}
function previewExited(code) {
  previewIssue.exited = code;
  previewChanged();
}
function previewRecovered() {
  previewIssue.burst = null;
  previewIssue.exited = null;
  previewChanged();
}

// A new turn takes over the error: the notice goes, and only errors from now on count.
async function previewTurnStarted() {
  Object.assign(previewIssue, { pending: null, burst: undefined, exited: null, changedAt: 0 });
  if (previewIssue.recorded === null) return;
  previewIssue.recorded = null;
  await record("preview-error-cleared", { reason: "turn" });
}

// A burst of lines settles into one state once the log has been quiet for a moment.
function settlePreview() {
  const issue = previewIssue;
  if (issue.carry) {
    issue.burst = scanPreviewLog(issue.carry, issue.burst);
    issue.carry = "";
  }
  if (typeof issue.burst === "string") issue.pending = issue.burst;
  else if (issue.burst === null) issue.pending = null;
  if (issue.exited !== null) issue.pending ??= `The dev server exited with code ${issue.exited}.`;
  Object.assign(issue, { burst: undefined, exited: null, changedAt: 0 });
}

function reconcilePreview() {
  // A journal with no conversation (an unclaimed warm sandbox) stays empty.
  if (last === 0 || !previewRecord({ active, ...previewIssue })) return;
  void serial(async () => {
    const kind = previewRecord({ active, ...previewIssue });
    if (kind === "preview-error-cleared") {
      previewIssue.recorded = null;
      await record(kind, { reason: "recovered" });
    } else if (kind === "preview-error") {
      const summary = previewIssue.pending;
      const { output } = await readTerminalTail(terminalLog);
      previewIssue.recorded = summary;
      await record(kind, { summary: redact(summary), tail: previewTail(redact(stripVTControlCharacters(output))) });
    }
  }).catch(() => console.error("Could not record the preview error"));
}

async function watchPreview() {
  const read = await readLogFrom(terminalLog, previewIssue.offset);
  previewIssue.offset = read.offset;
  if (read.rewritten) previewIssue.carry = "";
  if (read.text) {
    const text = previewIssue.carry + stripVTControlCharacters(read.text);
    const end = text.lastIndexOf("\n") + 1;
    previewIssue.carry = text.slice(end).slice(-4096);
    previewIssue.burst = scanPreviewLog(text.slice(0, end), previewIssue.burst);
    previewChanged();
    return;
  }
  if (previewIssue.changedAt && Date.now() - previewIssue.changedAt < 1500) return;
  if (previewIssue.changedAt) settlePreview();
  reconcilePreview();
}
function schedulePreviewWatch() {
  setTimeout(() => {
    void watchPreview().catch(() => undefined).finally(schedulePreviewWatch);
  }, 1000).unref();
}

// Private POST bodies are small JSON. The limit holds without a content-length, too.
const postLimit = 64 * 1024;
const tooLarge = Symbol("too large");
async function readJson(request) {
  if (Number(request.headers.get("content-length")) > postLimit) return tooLarge;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > postLimit) {
      await reader.cancel().catch(() => undefined);
      return tooLarge;
    }
    chunks.push(value);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return null; }
}

/** The web's in-memory ChatGPT access for Codex turns, or null when it is malformed. */
function codexAccessOf(value) {
  const { accessToken, chatgptAccountId } = value ?? {};
  if (typeof accessToken !== "string" || !accessToken || accessToken.length > 16_384 ||
      typeof chatgptAccountId !== "string" || !chatgptAccountId || chatgptAccountId.length > 256)
    return null;
  return { accessToken, chatgptAccountId };
}
function acceptCodexAccess(access) {
  suppliedSecrets.add(access.accessToken);
  codexAuth = access;
}
// Applies from the next Claude turn; a running turn keeps the token it started with. The web
// says `rejected` while Connections shows the token refused. The refused token itself (supplied
// before the web marked it) keeps the hold unless it was pasted again after the refusal.
function acceptClaudeAccess(access) {
  if (access.rejected) {
    claudeHold = "rejected";
    return;
  }
  if (access.token) suppliedSecrets.add(access.token);
  ownerClaudeToken = access.token ?? undefined;
  const refusedAgain = access.token && claudeRejected &&
    tokenFingerprint(access.token) === claudeRejected.fingerprint &&
    !(Date.parse(access.since) > Date.parse(claudeRejected.at));
  claudeHold = refusedAgain ? "rejected" : false;
}

const runtimeServer = Bun.serve({
  port: runtimePort,
  hostname: "0.0.0.0",
  idleTimeout: 0,
  maxRequestBodySize: 50 * 1024 * 1024,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/ping") return new Response("ok");
    // The MCP token is accepted on /mcp only, and the runtime bearer is not accepted there.
    if (url.pathname === "/mcp") {
      if (!sameSecret(request.headers.get("authorization"), mcpBearer)) return new Response(null, { status: 401 });
      lastUse = Date.now();
      return previewMcp(request);
    }
    if (!sameSecret(request.headers.get("authorization"), authorityBearer)) return new Response(null, { status: 401 });
    if (retiring) return new Response(null, { status: 503 });
    // Reading status, or asking to retire, never counts as use; a preview lease is not chat use.
    if (!["/status", "/retire", "/preview-lease"].includes(url.pathname)) lastUse = Date.now();
    if (url.pathname === "/retire" && request.method === "POST") {
      return serial(() => {
        const response = retire({ active, queued, requests }, () => process.exit(0));
        if (response.status === 202) {
          retiring = true;
          console.info("[doable] retired to free a sandbox slot");
        }
        return response;
      });
    }
    if (url.pathname === "/preview-lease" && request.method === "POST") {
      lastPreviewLease = Date.now();
      return new Response(null, { status: 204 });
    }
    const attachment = attachmentPath.exec(url.pathname);
    if (attachment && request.method === "PUT") {
      requests++;
      return receiveAttachment(request, attachment[1], attachment[2])
        .catch(() => new Response(null, { status: 503 }))
        .finally(() => { requests--; lastUse = Date.now(); });
    }
    const input = request.method === "POST" ? await readJson(request) : null;
    if (input === tooLarge) return new Response(null, { status: 413 });
    if (url.pathname === "/github" && request.method === "POST") {
      if (typeof input?.token !== "string" || !/^(?:gh[opusr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})$/u.test(input.token)) {
        return new Response(null, { status: 400 });
      }
      return serial(() => {
        githubToken = input.token;
        return new Response(null, { status: 204 });
      });
    }
    // The web hands over ChatGPT access when a Codex thread's event stream opens, so a prompt
    // queued before a restart is sent.
    if (url.pathname === "/codex-auth" && request.method === "POST") {
      const access = codexAccessOf(input);
      if (!access) return new Response(null, { status: 400 });
      return serial(async () => {
        if (retiring) return new Response(null, { status: 503 });
        acceptCodexAccess(access);
        await sendQueued();
        return new Response(null, { status: 204 });
      });
    }
    // The owner's Claude token (or null for the server token), handed over when a Claude
    // thread's event stream opens; a send carries it too.
    if (url.pathname === "/claude-auth" && request.method === "POST") {
      const access = claudeAccessOf(input);
      if (!access) return new Response(null, { status: 400 });
      return serial(async () => {
        if (retiring) return new Response(null, { status: 503 });
        acceptClaudeAccess(access);
        await sendQueued();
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
        // What the web weighs when it must retire a sandbox to start another.
        active,
        queued: queued !== null,
        empty: last === 0,
        idleMs: Date.now() - lastUse,
        viewers: listeners.size,
        journalIdleMs: Date.now() - lastRecordAt,
        previewIdleMs: lastPreviewLease ? Date.now() - lastPreviewLease : null,
        claudeRejected,
        codexRejected,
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
    return serial(async () => {
      if (retiring) return new Response(null, { status: 503 });
      if (input?.action === "stop" && active) {
        if (codexTurn) codexTurn.interrupt();
        else {
          if (!socket || socket.readyState !== WebSocket.OPEN) return new Response(null, { status: 409 });
          socket.send(JSON.stringify({ type: "control_request", request_id: crypto.randomUUID(), request: { subtype: "interrupt" } }));
        }
      } else if (input?.action === "remove" && queued !== null) {
        queued = null;
        heldSince = undefined;
        await record("queue", null);
      } else if (["send", "edit"].includes(input?.action) && typeof input.prompt === "string" && (input.prompt.trim() || input.attachmentText) && Buffer.byteLength(input.prompt) <= 16_000) {
        const choice = choiceOf(input);
        if ((input.model !== undefined && !choice.model) || (input.effort !== undefined && !choice.effort)) {
          return new Response(null, { status: 400 });
        }
        const codex = choice.agent === "codex" ? codexAccessOf(input.codex) : undefined;
        const claude = choice.agent !== "codex" && input.claude !== undefined
          ? claudeAccessOf(input.claude === null ? { token: null } : input.claude)
          : undefined;
        if (codex === null || claude === null) return new Response(null, { status: 400 });
        if (codex) acceptCodexAccess(codex);
        if (claude) acceptClaudeAccess(claude);
        // An older web never says which Claude token to use; its send settles it as the current
        // one, so neither a boot-restored prompt nor later ones wait for an answer that won't come.
        else if (choice.agent !== "codex" && claudeHold === "unknown") claudeHold = false;
        // The access a send carries may release a held prompt: it goes first, and this send
        // queues behind it. An edit replaces the held prompt instead.
        if (input.action === "send" && queued !== null && !active) await sendQueued();
        if (input.action === "edit" ? queued === null : queued !== null) return new Response(null, { status: 409 });
        // A Claude prompt that cannot go yet (a refused token) waits in the queue, visibly. A
        // send that never said which token (an older web) runs on the current one.
        const held = choice.agent !== "codex" && claudeHold === "rejected";
        if (active || input.action === "edit" || held) {
          queued = input.prompt.trim();
          queuedChoice = choice;
          await record("queue", queued, choice);
          // An edit while idle (a prompt that waited for agent access) goes now, if it can.
          await sendQueued();
        } else await sendMessage(input.prompt.trim(), choice);
      } else return new Response(null, { status: 400 });
      return new Response(null, { status: 204 });
    });
  },
});
// ECS stops a task with SIGTERM (a retired, hung or rolled sandbox): finish the journal appends
// in flight, answer nothing new, and exit before the SIGKILL.
process.once("SIGTERM", () => {
  retiring = true;
  console.info("[doable] stopping");
  void Promise.race([tail, Bun.sleep(5000)]).finally(() => process.exit(0));
});
console.info(`[doable] listening on ${runtimeServer.port} (${Date.now() - startup}ms)`);
// A prompt queued before the sandbox stopped is sent once recovery ends, never left blocking sends.
void serial(sendQueued).catch(() => console.error("Could not send the restored queued message"));
void restoreApp().catch(() => console.error("Could not restore the preview"));
schedulePreviewWatch();
