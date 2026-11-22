import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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

async function bootRuntime(journal, env = {}) {
  const root = await mkdtemp(join(tmpdir(), "doable-chat-test-"));
  await mkdir(join(root, "app"), { recursive: true });
  await writeFile(join(root, "app", "README.md"), "fixture\n");
  await mkdir(join(root, "bin"));
  await writeFile(join(root, "bin", "codex"), codexFixture, { mode: 0o700 });
  if (journal !== undefined) await writeFile(join(root, "events.jsonl"), journal, { mode: 0o600 });
  const port = await freePort();
  const child = spawn("bun", [join(import.meta.dirname, "chat.mjs")], {
    env: {
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
      HOME: root,
      CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-synthetic",
      DOABLE_CHAT_AUTHORITY: authority,
      DOABLE_CHAT_ROOT: root,
      DOABLE_RUNTIME_PORT: String(port),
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
  const stop = async () => {
    child.kill();
    await rm(root, { recursive: true, force: true });
  };
  const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
  return { call, records, stop, child, exited, alive: () => child.exitCode === null, stderr: () => stderr };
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
    { DOABLE_CODEX_QUEUE_HOLD_MS: "500" },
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
