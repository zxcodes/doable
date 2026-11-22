import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// Boots the real runtime (Bun, as in the image) against a temporary sandbox root, with a
// recorded-shape Codex app-server on PATH. No Claude or Codex account is ever reached.
const authority = "a".repeat(64);
const codexFixture = `#!${process.execPath}
const { createInterface } = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (!id) return;
  if (method === 'account/login/start' && params.accessToken !== 'synthetic-access') process.exit(6);
  send({ id, result: method === 'thread/start' || method === 'thread/resume' ? { thread: { id: 'thread-1' } } : {} });
  if (method === 'turn/start') {
    send({ method: 'turn/started', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'inProgress' } } });
    send({ method: 'item/completed', params: { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'answer-1', type: 'agentMessage', text: 'Done' } } });
    send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } } });
  }
});`;

// A Codex app-server that, like Codex 0.169.0 does for a model's call, reaches Doable's MCP
// server from the -c config it was started with and the bearer named by bearer_token_env_var,
// calls expose_app, and reports it as an mcpToolCall item (the recorded Codex 0.162.1 shape).
// It notes its argv and that bearer for the test to look for.
const codexMcpFixture = `#!${process.execPath}
const { writeFileSync } = require('node:fs');
const { createInterface } = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
const config = (key) => {
  const flag = process.argv.findIndex((value, index) => process.argv[index - 1] === '-c' && value.startsWith(key + '='));
  return flag === -1 ? undefined : process.argv[flag].slice(key.length + 1);
};
const url = JSON.parse(config('mcp_servers.doable.url'));
const bearer = process.env[JSON.parse(config('mcp_servers.doable.bearer_token_env_var'))];
writeFileSync(process.env.HOME + '/codex-launch.json', JSON.stringify({ argv: process.argv, bearer, approval: config('mcp_servers.doable.default_tools_approval_mode') }));
const mcp = (body) => fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', ...body }) }).then((response) => response.json());
const command = "node -e \\"require('http').createServer((q, s) => s.end('ok')).listen(5173, '127.0.0.1'); setTimeout(() => process.exit(0), 5000)\\"";
createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method } = JSON.parse(line);
  if (!id) return;
  send({ id, result: method === 'thread/start' || method === 'thread/resume' ? { thread: { id: 'thread-1' } } : {} });
  if (method !== 'turn/start') return;
  const at = { threadId: 'thread-1', turnId: 'turn-1' };
  send({ method: 'turn/started', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'inProgress' } } });
  const tools = await mcp({ id: 1, method: 'tools/list' });
  if (tools.result.tools[0].name !== 'expose_app') process.exit(7);
  const item = { type: 'mcpToolCall', id: 'call_expose', server: 'doable', tool: 'expose_app', status: 'inProgress', arguments: { port: 5173, name: 'Timer', command }, result: null, error: null };
  send({ method: 'item/started', params: { ...at, item } });
  const called = await mcp({ id: 2, method: 'tools/call', params: { name: 'expose_app', arguments: item.arguments } });
  const failed = called.result.isError === true;
  send({ method: 'item/completed', params: { ...at, item: { ...item, status: failed ? 'failed' : 'completed', result: { content: called.result.content, structuredContent: null, _meta: null } } } });
  send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } } });
});`;

// A recorded-shape Claude Code behind the real stdio bridge: it answers the bridge's attach,
// notes which credential it was started with, echoes it in a reply (the journal must redact
// it), and refuses any token containing "refused" the way the CLI does (an API retry on 401).
const claudeFixture = `#!${process.execPath}
const { appendFileSync } = require('node:fs');
const { createInterface } = require('node:readline');
const home = process.env.HOME;
const token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
appendFileSync(home + '/pids', process.pid + '\\n' + process.ppid + '\\n');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  const frame = JSON.parse(line);
  if (frame.type === 'control_request' && frame.request.subtype === 'initialize')
    send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, pending_permission_requests: [], response: { session_state: 'idle' } } });
  if (frame.type !== 'user') return;
  appendFileSync(home + '/used-tokens', token + '\\n');
  if (token.includes('refused')) {
    // As the CLI does, after a moment: long enough to queue a prompt behind the turn.
    setTimeout(() => send({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 500, error_status: 401, error: 'authentication_failed', session_id: 's', uuid: 'retry-1' }), 400);
    return;
  }
  send({ type: 'assistant', message: { id: 'm-' + Date.now(), role: 'assistant', content: [{ type: 'text', text: 'Started with ' + token }] }, parent_tool_use_id: null, session_id: 's', uuid: 'a-' + Date.now() });
  // A burst of progress frames, so the last ones are still being persisted when the socket closes.
  if (token.includes('exits'))
    for (let i = 0; i < 200; i++) send({ type: 'stream_event', event: { type: 'ping', i }, session_id: 's', uuid: 'p-' + i });
  send({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed', result: 'Done', session_id: 's', uuid: 'r-' + Date.now() });
  // A process that finishes its turn and exits at once: its last frames race the socket's close.
  if (token.includes('exits')) process.stdout.write('', () => process.exit(0));
});`;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function bootRuntime(journal, env = {}, codex = codexFixture) {
  const root = await mkdtemp(join(tmpdir(), "doable-chat-test-"));
  await mkdir(join(root, "app"), { recursive: true });
  await writeFile(join(root, "app", "README.md"), "fixture\n");
  await mkdir(join(root, "bin"));
  await writeFile(join(root, "bin", "codex"), codex, { mode: 0o700 });
  await writeFile(join(root, "bin", "claude"), claudeFixture, { mode: 0o700 });
  if (journal !== undefined) await writeFile(join(root, "events.jsonl"), journal, { mode: 0o600 });
  const port = await freePort();
  const bridgePort = await freePort();
  const child = spawn("bun", [join(import.meta.dirname, "chat.mjs")], {
    env: {
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
      HOME: root,
      CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-synthetic",
      DOABLE_CHAT_AUTHORITY: authority,
      DOABLE_CHAT_ROOT: root,
      DOABLE_RUNTIME_PORT: String(port),
      DOABLE_BRIDGE_SCRIPT: join(import.meta.dirname, "bridge", "stdio-ws-bridge.ts"),
      DOABLE_BRIDGE_PORT: String(bridgePort),
      ...env,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const base = `http://127.0.0.1:${port}`;
  const call = (path, init = {}) => fetch(`${base}${path}`, {
    ...init, headers: { authorization: `Bearer ${authority}`, ...init.headers },
  });
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`The runtime exited during boot: ${stderr}`);
    const ready = await fetch(`${base}/ping`).then((response) => response.ok).catch(() => false);
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const records = async () => (await readFile(join(root, "events.jsonl"), "utf8"))
    .split("\n").filter(Boolean).flatMap((text) => { try { return [JSON.parse(text)]; } catch { return []; } });
  const usedTokens = async () =>
    (await readFile(join(root, "used-tokens"), "utf8").catch(() => "")).split("\n").filter(Boolean);
  const stop = async () => {
    child.kill();
    // The runtime's Claude processes (fixture and bridge) outlive it, as in a container's end.
    const pids = (await readFile(join(root, "pids"), "utf8").catch(() => "")).split("\n").filter(Boolean);
    for (const pid of pids) try { process.kill(Number(pid)); } catch { /* already gone */ }
    await rm(root, { recursive: true, force: true });
  };
  const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
  return { root, call, records, usedTokens, stop, child, exited, alive: () => child.exitCode === null, stderr: () => stderr };
}

async function until(check, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out");
}

const record = (index, kind, data, choice) =>
  `${JSON.stringify({ index, at: "2026-11-22T00:00:00.000Z", kind, data, choice })}\n`;

test("a torn final journal line never stops boot, and replay and new records still read", { timeout: 20_000 }, async () => {
  const runtime = await bootRuntime(
    `${record(1, "message", { prompt: "Build a timer" })}${record(2, "end", { failed: false })}{"index":3,"at":"2026-`,
  );
  try {
    assert.equal(runtime.alive(), true);
    const events = await runtime.call("/events?after=0");
    const reader = events.body.getReader();
    let text = "";
    while (!text.includes("event: ready")) text += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    assert.deepEqual([...text.matchAll(/"index":(\d+)/gu)].map((match) => Number(match[1])), [1, 2]);
    const status = await (await runtime.call("/status")).json();
    assert.equal(status.status, "ready");
    assert.equal(status.empty, false);
    assert.match(runtime.stderr(), /torn journal line/u);
  } finally {
    await runtime.stop();
  }
});

test("a Codex prompt queued before a restart waits for ChatGPT access, then is sent", { timeout: 20_000 }, async () => {
  const runtime = await bootRuntime(
    `${record(1, "message", { prompt: "Build a timer" })}${record(2, "queue", "Add a reset button", { agent: "codex" })}`,
  );
  try {
    // Boot recovery ends the interrupted turn; the queued prompt is neither failed nor dropped.
    await until(async () => (await runtime.records()).some((entry) => entry.kind === "end"));
    await new Promise((resolve) => setTimeout(resolve, 300));
    let status = await (await runtime.call("/status")).json();
    assert.equal(status.queued, true);
    assert.equal((await runtime.records()).some((entry) => /queued message/u.test(entry.data?.error ?? "")), false);

    const refused = await runtime.call("/codex-auth", { method: "POST", body: JSON.stringify({ accessToken: "" }) });
    assert.equal(refused.status, 400);
    const accepted = await runtime.call("/codex-auth", {
      method: "POST",
      body: JSON.stringify({ accessToken: "synthetic-access", chatgptAccountId: "account" }),
    });
    assert.equal(accepted.status, 204);
    const entries = await until(async () => {
      const all = await runtime.records();
      return all.filter((entry) => entry.kind === "end").length === 2 ? all : null;
    });
    const sent = entries.find((entry) => entry.kind === "message" && entry.data.prompt === "Add a reset button");
    assert.ok(sent);
    assert.deepEqual(entries.at(-1).data, { failed: false });
    status = await (await runtime.call("/status")).json();
    assert.equal(status.queued, false);
    assert.equal(status.status, "ready");
    assert.doesNotMatch(JSON.stringify(entries), /synthetic-access/u);
  } finally {
    await runtime.stop();
  }
});

test("Codex gets Doable's MCP server with its token out of argv, and its expose_app call shows the Open Preview card", { timeout: 30_000 }, async () => {
  const runtime = await bootRuntime(undefined, {}, codexMcpFixture);
  try {
    const sent = await runtime.call("/messages", {
      method: "POST",
      body: JSON.stringify({ action: "send", prompt: "Build a timer", agent: "codex", codex: { accessToken: "synthetic-access", chatgptAccountId: "account" } }),
    });
    assert.equal(sent.status, 204);
    const entries = await until(async () => {
      const all = await runtime.records();
      return all.some((entry) => entry.kind === "end") ? all : null;
    }, 20_000);
    const launch = JSON.parse(await readFile(join(runtime.root, "codex-launch.json"), "utf8"));
    assert.match(launch.bearer, /^[a-f0-9]{64}$/u);
    assert.equal(launch.approval, '"approve"');
    assert.ok(launch.argv.includes('shell_environment_policy.exclude=["DOABLE_MCP_TOKEN"]'));
    for (const text of [launch.argv.join(" "), JSON.stringify(entries), runtime.stderr()])
      assert.equal(text.includes(launch.bearer), false);
    assert.deepEqual(entries.find((entry) => entry.kind === "exposed-app").data, { port: 5173, title: "Timer" });
    const use = entries.find((entry) => entry.kind === "frame" && entry.data.message?.content[0].type === "tool_use");
    assert.equal(use.data.message.content[0].name, "mcp__doable__expose_app");
    const result = entries.find((entry) => entry.kind === "frame" && entry.data.message?.content[0].type === "tool_result");
    assert.equal(result.data.message.content[0].is_error, false);
    assert.match(result.data.message.content[0].content, /Open Preview card/u);
    assert.deepEqual(entries.at(-1).data, { failed: false });
  } finally {
    await runtime.stop();
  }
});

// A Codex app-server whose first turn hits the usage limit (a spent window, then the turn's
// TurnError) and whose second is refused its ChatGPT sign-in mid-turn; shapes of app-server 0.169.0.
const codexLimitFixture = `#!${process.execPath}
const { createInterface } = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
const done = (error) => send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'failed', error } } });
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === 'refresh-1') { done({ message: 'unexpected status 401 Unauthorized', codexErrorInfo: 'unauthorized' }); return; }
  if (!id) return;
  send({ id, result: method === 'thread/start' || method === 'thread/resume' ? { thread: { id: 'thread-1' } } : {} });
  if (method !== 'turn/start') return;
  send({ method: 'turn/started', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'inProgress' } } });
  if (params.input[0].text === 'Refuse me') {
    send({ id: 'refresh-1', method: 'account/chatgptAuthTokens/refresh', params: { reason: 'unauthorized', previousAccountId: 'account' } });
    return;
  }
  send({ method: 'account/rateLimits/updated', params: { rateLimits: { limitId: 'codex', primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 }, secondary: null } } });
  done({ message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded' });
});`;

test("a Codex usage limit reports limited until its reset, and a refused sign-in names the token", { timeout: 30_000 }, async () => {
  const runtime = await bootRuntime(undefined, {}, codexLimitFixture);
  const send = (prompt) => runtime.call("/messages", {
    method: "POST",
    body: JSON.stringify({ action: "send", prompt, agent: "codex", codex: { accessToken: "synthetic-access", chatgptAccountId: "account" } }),
  });
  const ends = async (count) => until(async () => {
    const all = await runtime.records();
    return all.filter((entry) => entry.kind === "end").length >= count ? all : null;
  }, 20_000);
  try {
    assert.equal((await send("Build a timer")).status, 204);
    let entries = await ends(1);
    assert.deepEqual(entries.at(-1).data, { failed: true });
    const status = await (await runtime.call("/status")).json();
    assert.equal(status.status, "limited");
    assert.ok(Date.parse(status.limit.until) > Date.now() + 3_000_000);
    assert.equal(status.codexRejected, null);
    assert.equal((await send("Refuse me")).status, 204);
    entries = await ends(2);
    assert.deepEqual(entries.at(-1).data, { failed: true, error: "ChatGPT refused the sign-in. Reconnect Codex in Connections." });
    const refused = await (await runtime.call("/status")).json();
    assert.equal(refused.codexRejected.fingerprint, createHash("sha256").update("synthetic-access").digest("hex"));
    assert.doesNotMatch(JSON.stringify(entries), /synthetic-access/u);
  } finally {
    await runtime.stop();
  }
});

test("a preview lease keeps the sandbox awake but is not chat use for retirement", { timeout: 20_000 }, async () => {
  const runtime = await bootRuntime();
  try {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal((await runtime.call("/preview-lease", { method: "POST" })).status, 204);
    const status = await (await runtime.call("/status")).json();
    assert.ok(status.idleMs >= 1000, `idleMs ${status.idleMs}`);
    assert.equal(typeof status.journalIdleMs, "number");
  } finally {
    await runtime.stop();
  }
});

test("rejects a wrong bearer and a chunked body over 64 KiB", { timeout: 20_000 }, async () => {
  const runtime = await bootRuntime();
  try {
    const wrong = await runtime.call("/status", { headers: { authorization: `Bearer ${"b".repeat(64)}` } });
    assert.equal(wrong.status, 401);
    const chunk = new TextEncoder().encode(" ".repeat(16 * 1024));
    const body = new ReadableStream({
      start(controller) {
        for (let i = 0; i < 5; i++) controller.enqueue(chunk);
        controller.close();
      },
    });
    const large = await runtime.call("/github", { method: "POST", body, duplex: "half" });
    assert.equal(large.status, 413);
  } finally {
    await runtime.stop();
  }
});

test("a Codex prompt held without ChatGPT access fails visibly after the hold, freeing the sandbox", { timeout: 20_000 }, async () => {
  const runtime = await bootRuntime(
    `${record(1, "message", { prompt: "Build a timer" })}${record(2, "end", { failed: false })}${record(3, "queue", "Add a reset button", { agent: "codex" })}`,
    { DOABLE_QUEUE_HOLD_MS: "500" },
  );
  try {
    const entries = await until(async () => {
      const all = await runtime.records();
      return all.some((entry) => entry.kind === "end" && entry.index > 3) ? all : null;
    });
    assert.deepEqual(entries.slice(3).map((entry) => entry.kind), ["queue", "message", "end"]);
    assert.equal(entries.at(-2).data.prompt, "Add a reset button");
    assert.deepEqual(entries.at(-1).data, { error: "Could not send the queued message: reconnect Codex in Connections." });
    const status = await (await runtime.call("/status")).json();
    assert.equal(status.queued, false);
    assert.equal(status.active, false);
    assert.equal(status.status, "failed");
  } finally {
    await runtime.stop();
  }
});

test("reports preview use separately and exits promptly on SIGTERM", { timeout: 20_000 }, async () => {
  const runtime = await bootRuntime();
  try {
    assert.equal((await (await runtime.call("/status")).json()).previewIdleMs, null);
    await runtime.call("/preview-lease", { method: "POST" });
    const { previewIdleMs } = await (await runtime.call("/status")).json();
    assert.ok(previewIdleMs >= 0 && previewIdleMs < 1000, `previewIdleMs ${previewIdleMs}`);
    const started = Date.now();
    runtime.child.kill("SIGTERM");
    const { code } = await runtime.exited;
    assert.equal(code, 0);
    assert.ok(Date.now() - started < 3000);
  } finally {
    await runtime.stop();
  }
});

const serverToken = "sk-ant-oat01-synthetic";
const ownerToken = `sk-ant-oat01-owner${"o".repeat(40)}`;
const refusedToken = `sk-ant-oat01-refused${"r".repeat(40)}`;
const post = (body) => ({ method: "POST", body: JSON.stringify(body) });
const ends = (runtime, count) => until(async () => {
  const all = await runtime.records();
  return all.filter((entry) => entry.kind === "end").length >= count ? all : null;
}, 15_000);

test("/claude-auth needs the runtime bearer and a setup token", { timeout: 20_000 }, async () => {
  const runtime = await bootRuntime();
  try {
    const anonymous = await fetch(new URL("/claude-auth", (await runtime.call("/ping")).url), post({ token: ownerToken }));
    assert.equal(anonymous.status, 401);
    const wrong = await runtime.call("/claude-auth", { ...post({ token: ownerToken }), headers: { authorization: `Bearer ${"b".repeat(64)}` } });
    assert.equal(wrong.status, 401);
    assert.equal((await runtime.call("/claude-auth", post({ token: `sk-ant-api03-${"k".repeat(40)}` }))).status, 400);
    assert.equal((await runtime.call("/claude-auth", post({}))).status, 400);
    assert.equal((await runtime.call("/claude-auth", post({ token: ownerToken }))).status, 204);
    assert.equal((await runtime.call("/claude-auth", post({ token: null }))).status, 204);
    assert.equal((await (await runtime.call("/status")).json()).claudeRejected, null);
  } finally {
    await runtime.stop();
  }
});

test("a Claude turn uses the owner's token when supplied, else the server token, and the journal shows neither", { timeout: 40_000 }, async () => {
  const runtime = await bootRuntime();
  try {
    assert.equal((await runtime.call("/messages", post({ action: "send", prompt: "Build a timer", claude: null }))).status, 204);
    await ends(runtime, 1);
    assert.equal((await runtime.call("/claude-auth", post({ token: ownerToken }))).status, 204);
    assert.equal((await runtime.call("/messages", post({ action: "send", prompt: "Add a reset button" }))).status, 204);
    await ends(runtime, 2);
    // Remove in Connections: the web sends null and the next turn is back on the server token.
    assert.equal((await runtime.call("/messages", post({ action: "send", prompt: "Add laps", claude: null }))).status, 204);
    await ends(runtime, 3);
    assert.equal((await runtime.call("/messages", post({ action: "send", prompt: "Dark mode", claude: { token: ownerToken } }))).status, 204);
    const entries = await ends(runtime, 4);
    assert.deepEqual(await runtime.usedTokens(), [serverToken, ownerToken, serverToken, ownerToken]);
    assert.deepEqual(entries.filter((entry) => entry.kind === "end").map((entry) => entry.data), Array.from({ length: 4 }, () => ({ failed: false })));
    const journal = JSON.stringify(entries);
    assert.match(journal, /Started with \[redacted\]/u);
    assert.doesNotMatch(journal, /sk-ant-oat01/u);
    assert.equal((await runtime.call("/messages", post({ action: "send", prompt: "x", claude: { token: "nope" } }))).status, 400);
  } finally {
    await runtime.stop();
  }
});

test("Claude refusing the owner's token ends the turn, holds the prompt behind it, and reports it for the web", { timeout: 40_000 }, async () => {
  const runtime = await bootRuntime();
  try {
    const before = Date.now();
    const savedAt = new Date(before - 60_000).toISOString();
    const sent = await runtime.call("/messages", post({ action: "send", prompt: "Build a timer", claude: { token: refusedToken, since: savedAt } }));
    assert.equal(sent.status, 204);
    assert.equal((await runtime.call("/messages", post({ action: "send", prompt: "Add laps", claude: { token: refusedToken, since: savedAt } }))).status, 204);
    const entries = await ends(runtime, 1);
    assert.deepEqual(entries.at(-1).data, { failed: true, error: "Claude refused your token. Reconnect Claude Code in Connections." });
    await new Promise((resolve) => setTimeout(resolve, 500));
    // The queued prompt is kept, not spent on the refused token or retried on the server token.
    assert.deepEqual(await runtime.usedTokens(), [refusedToken]);
    let status = await (await runtime.call("/status")).json();
    assert.equal(status.status, "failed");
    assert.equal(status.active, false);
    assert.equal(status.queued, true);
    assert.equal(status.claudeRejected.fingerprint, createHash("sha256").update(refusedToken).digest("hex"));
    assert.ok(Date.parse(status.claudeRejected.at) >= before - 1000);
    // The refused token again (supplied before the web marked it) and the web's own "rejected"
    // keep holding it.
    assert.equal((await runtime.call("/claude-auth", post({ token: refusedToken, since: savedAt }))).status, 204);
    assert.equal((await runtime.call("/claude-auth", post({ rejected: true }))).status, 204);
    await new Promise((resolve) => setTimeout(resolve, 300));
    status = await (await runtime.call("/status")).json();
    assert.equal(status.queued, true);
    assert.deepEqual(await runtime.usedTokens(), [refusedToken]);
    // A new token sends it.
    assert.equal((await runtime.call("/claude-auth", post({ token: ownerToken, since: new Date().toISOString() }))).status, 204);
    const all = await ends(runtime, 2);
    assert.equal(all.findLast((entry) => entry.kind === "message").data.prompt, "Add laps");
    assert.deepEqual(all.at(-1).data, { failed: false });
    assert.deepEqual(await runtime.usedTokens(), [refusedToken, ownerToken]);
    assert.doesNotMatch(JSON.stringify(all) + JSON.stringify(status), /sk-ant-oat01/u);
  } finally {
    await runtime.stop();
  }
});

test("after a restart a queued Claude prompt waits for the web's word, and a rejected connection keeps it held", { timeout: 40_000 }, async () => {
  const runtime = await bootRuntime(
    `${record(1, "message", { prompt: "Build a timer" })}${record(2, "end", { failed: false })}${record(3, "queue", "Add laps", {})}`,
    { DOABLE_QUEUE_HOLD_MS: "1500" },
  );
  try {
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal((await (await runtime.call("/status")).json()).queued, true);
    assert.equal((await runtime.call("/claude-auth", post({ rejected: true }))).status, 204);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(await runtime.usedTokens(), []);
    // Still refused when the hold runs out: it fails visibly instead of using the server token.
    const entries = await until(async () => {
      const all = await runtime.records();
      return all.some((entry) => entry.kind === "end" && entry.index > 3) ? all : null;
    }, 10_000);
    assert.deepEqual(entries.slice(3).map((entry) => entry.kind), ["queue", "message", "end"]);
    assert.deepEqual(entries.at(-1).data, { error: "Could not send the queued message: reconnect Claude Code in Connections." });
    assert.deepEqual(await runtime.usedTokens(), []);
  } finally {
    await runtime.stop();
  }
});

test("after a restart the web's token (or the server token, when not connected) sends the queued Claude prompt", { timeout: 40_000 }, async () => {
  const runtime = await bootRuntime(
    `${record(1, "message", { prompt: "Build a timer" })}${record(2, "end", { failed: false })}${record(3, "queue", "Add laps", {})}`,
  );
  try {
    assert.equal((await runtime.call("/claude-auth", post({ token: null }))).status, 204);
    const entries = await ends(runtime, 2);
    assert.equal(entries.findLast((entry) => entry.kind === "message").data.prompt, "Add laps");
    assert.deepEqual(await runtime.usedTokens(), [serverToken]);
  } finally {
    await runtime.stop();
  }
});

test("a Claude process that sends its result and exits at once still ends the turn normally", { timeout: 30_000 }, async () => {
  const runtime = await bootRuntime(undefined, { CLAUDE_CODE_OAUTH_TOKEN: `sk-ant-oat01-exits${"e".repeat(40)}` });
  try {
    for (const [count, prompt] of [[1, "Build a timer"], [2, "Add laps"]]) {
      assert.equal((await runtime.call("/messages", post({ action: "send", prompt, claude: null }))).status, 204);
      const entries = await ends(runtime, count);
      assert.deepEqual(entries.at(-1).data, { failed: false });
      assert.ok(entries.some((entry) => entry.kind === "frame" && entry.data.type === "result" && entry.index > entries.findLastIndex((e) => e.kind === "message")));
    }
  } finally {
    await runtime.stop();
  }
});

test("a send that never says which Claude token (an older web) runs at once on the current token", { timeout: 30_000 }, async () => {
  const runtime = await bootRuntime();
  try {
    assert.equal((await runtime.call("/messages", post({ action: "send", prompt: "Build a timer" }))).status, 204);
    assert.deepEqual((await ends(runtime, 1)).at(-1).data, { failed: false });
    assert.deepEqual(await runtime.usedTokens(), [serverToken]);
  } finally {
    await runtime.stop();
  }
});

test("a send's Claude access releases the held prompt, which goes first, and the send queues behind it", { timeout: 40_000 }, async () => {
  const runtime = await bootRuntime(
    `${record(1, "message", { prompt: "Build a timer" })}${record(2, "end", { failed: false })}${record(3, "queue", "Add laps", {})}`,
  );
  try {
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal((await (await runtime.call("/status")).json()).queued, true);
    const sent = await runtime.call("/messages", post({ action: "send", prompt: "Dark mode", claude: { token: ownerToken, since: new Date().toISOString() } }));
    assert.equal(sent.status, 204);
    const entries = await ends(runtime, 3);
    assert.deepEqual(entries.filter((entry) => entry.kind === "message").slice(1).map((entry) => entry.data.prompt), ["Add laps", "Dark mode"]);
    assert.deepEqual(await runtime.usedTokens(), [ownerToken, ownerToken]);
  } finally {
    await runtime.stop();
  }
});

test("after a restart nobody says which Claude token: the held prompt goes on the server token when the hold runs out", { timeout: 40_000 }, async () => {
  const runtime = await bootRuntime(
    `${record(1, "message", { prompt: "Build a timer" })}${record(2, "end", { failed: false })}${record(3, "queue", "Add laps", {})}`,
    { DOABLE_QUEUE_HOLD_MS: "800" },
  );
  try {
    const entries = await ends(runtime, 2);
    assert.equal(entries.findLast((entry) => entry.kind === "message").data.prompt, "Add laps");
    assert.deepEqual(entries.at(-1).data, { failed: false });
    assert.deepEqual(await runtime.usedTokens(), [serverToken]);
  } finally {
    await runtime.stop();
  }
});
