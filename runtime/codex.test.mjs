import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { openCodex } from "./codex.mjs";

test("Codex emits transcript frames and interrupts the native turn, not the process", { timeout: 5000 }, async () => {
  const cwd = await mkdtemp(join(tmpdir(), "doable-codex-test-"));
  const path = process.env.PATH;
  // Wire shapes from Doable's command.jsonl and interrupt.jsonl recordings.
  const fixture = `#!${process.execPath}
const { createInterface } = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (!id) return;
  if (method === 'thread/resume' && params.threadId !== 'thread-1') process.exit(2);
  if (method === 'turn/interrupt' && (params.threadId !== 'thread-1' || params.turnId !== 'turn-1')) process.exit(3);
  send({ id, result: method === 'thread/resume' ? { thread: { id: 'thread-1' } } : {} });
  if (method === 'account/login/start') send({ method: 'account/updated', params });
  if (method === 'turn/start') {
    if (params.model !== 'gpt-6.1-sol' || params.effort !== 'high') process.exit(4);
    send({ method: 'turn/started', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'inProgress' } } });
    const item = { id: 'command-1', type: 'commandExecution', command: 'ls -la /workspace/repo', status: 'inProgress' };
    send({ method: 'item/started', params: { threadId: 'thread-1', turnId: 'turn-1', item } });
    send({ method: 'item/completed', params: { threadId: 'thread-1', turnId: 'turn-1', item: { ...item, status: 'completed', exitCode: 0, aggregatedOutput: 'hello.txt' } } });
    send({ method: 'item/agentMessage/delta', params: { threadId: 'thread-1', turnId: 'turn-1', itemId: 'answer-1', delta: 'Found hello.txt' } });
  }
  if (method === 'turn/interrupt') send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'interrupted' } } });
});`;
  await writeFile(join(cwd, "codex"), fixture, { mode: 0o700 });
  process.env.PATH = `${cwd}:${path}`;
  let turn;
  try {
    const frames = [];
    const { promise, resolve } = Promise.withResolvers();
    turn = await openCodex({
      cwd, home: join(cwd, "home"), instructions: "Test the stream", session: "thread-1",
      auth: { accessToken: "synthetic-secret", chatgptAccountId: "test" },
      onFrame: (frame) => frames.push(frame), onEnd: resolve,
    });
    turn.start("List files", { model: "gpt-6.1-sol", effort: "high" });
    turn.interrupt();
    assert.deepEqual(await promise, { stopped: true });
    assert.equal(frames.filter((frame) => frame.type === "assistant").length, 1);
    assert.equal(frames.find((frame) => frame.type === "user").message.content[0].content, "hello.txt");
    assert.equal(frames.find((frame) => frame.event?.type === "content_block_delta").event.delta.text, "Found hello.txt");
    assert.equal(frames.at(-1).terminal_reason, "aborted_streaming");
    assert.doesNotMatch(JSON.stringify(frames), /synthetic-secret/u);
  } finally {
    turn?.close();
    process.env.PATH = path;
    await rm(cwd, { recursive: true, force: true });
  }
});

test("Codex refreshes a rejected token with the newest one the web supplied, never the same one", { timeout: 5000 }, async () => {
  const cwd = await mkdtemp(join(tmpdir(), "doable-codex-test-"));
  const path = process.env.PATH;
  // Wire shapes from app-server's ChatgptAuthTokensRefresh{Params,Response} schema.
  const fixture = `#!${process.execPath}
const { createInterface } = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params, result, error } = JSON.parse(line);
  if (typeof id === 'string' && id.startsWith('refresh-')) {
    const done = (status) => send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status } } });
    if (id === 'refresh-1') {
      if (result?.accessToken !== 'fresh-token' || result.chatgptAccountId !== 'account') process.exit(5);
      send({ id: 'refresh-2', method: 'account/chatgptAuthTokens/refresh', params: { reason: 'unauthorized', previousAccountId: 'account' } });
    } else done(error && !result ? 'completed' : 'failed');
    return;
  }
  if (!id) return;
  if (method === 'account/login/start' && params.accessToken !== 'first-token') process.exit(6);
  send({ id, result: method === 'thread/start' ? { thread: { id: 'thread-1' } } : {} });
  if (method === 'turn/start') {
    send({ method: 'turn/started', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'inProgress' } } });
    send({ id: 'refresh-1', method: 'account/chatgptAuthTokens/refresh', params: { reason: 'unauthorized', previousAccountId: 'account' } });
  }
});`;
  await writeFile(join(cwd, "codex"), fixture, { mode: 0o700 });
  process.env.PATH = `${cwd}:${path}`;
  let turn;
  try {
    let auth = { accessToken: "first-token", chatgptAccountId: "account" };
    const { promise, resolve } = Promise.withResolvers();
    turn = await openCodex({
      cwd, home: join(cwd, "home"), instructions: "Test refresh", session: null,
      auth: () => auth, onFrame: () => {}, onEnd: resolve,
    });
    // A later send handed the runtime a newer token while this turn runs.
    auth = { accessToken: "fresh-token", chatgptAccountId: "account" };
    turn.start("Keep working", {});
    // The second refresh has nothing newer and is refused rather than repeating the token.
    assert.deepEqual(await promise, { failed: false });
  } finally {
    turn?.close();
    process.env.PATH = path;
    await rm(cwd, { recursive: true, force: true });
  }
});

test("a turn started after app-server exited still ends, so it never stays active", { timeout: 5000 }, async () => {
  const cwd = await mkdtemp(join(tmpdir(), "doable-codex-test-"));
  const path = process.env.PATH;
  // app-server opens the thread, then exits before the runtime starts the turn.
  const fixture = `#!${process.execPath}
const { createInterface } = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  if (!id) return;
  send({ id, result: method === 'thread/start' ? { thread: { id: 'thread-1' } } : {} });
  if (method === 'thread/start') setTimeout(() => process.exit(0), 10);
});`;
  await writeFile(join(cwd, "codex"), fixture, { mode: 0o700 });
  process.env.PATH = `${cwd}:${path}`;
  let turn;
  try {
    const exited = Promise.withResolvers();
    const ended = Promise.withResolvers();
    const ends = [];
    turn = await openCodex({
      cwd, home: join(cwd, "home"), instructions: "Test exit", session: null,
      auth: { accessToken: "synthetic-secret", chatgptAccountId: "test" },
      onFrame: () => {},
      onEnd: (outcome) => { ends.push(outcome); ended.resolve(); },
    });
    setTimeout(exited.resolve, 300);
    await exited.promise;
    assert.deepEqual(ends, []);
    turn.start("Build it", {});
    await ended.promise;
    assert.deepEqual(ends, [{ error: "Codex disconnected. The message was not replayed." }]);
  } finally {
    turn?.close();
    process.env.PATH = path;
    await rm(cwd, { recursive: true, force: true });
  }
});

test("a failed Codex MCP tool call journals as Claude's failed tool result", { timeout: 5000 }, async () => {
  const cwd = await mkdtemp(join(tmpdir(), "doable-codex-test-"));
  const path = process.env.PATH;
  // mcpToolCall wire shape from Doable's codex-0.162.1 recordings, with app-server's error field.
  const fixture = `#!${process.execPath}
const { createInterface } = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  if (!id) return;
  send({ id, result: method === 'thread/start' ? { thread: { id: 'thread-1' } } : {} });
  if (method !== 'turn/start') return;
  const at = { threadId: 'thread-1', turnId: 'turn-1' };
  const item = { type: 'mcpToolCall', id: 'call_1', server: 'doable', tool: 'expose_app', status: 'inProgress', arguments: { port: 5173, name: 'Timer', command: 'npm run dev' }, result: null, error: null };
  send({ method: 'item/started', params: { ...at, item } });
  send({ method: 'item/completed', params: { ...at, item: { ...item, status: 'failed', error: { message: 'App did not listen on port 5173' } } } });
  send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } } });
});`;
  await writeFile(join(cwd, "codex"), fixture, { mode: 0o700 });
  process.env.PATH = `${cwd}:${path}`;
  let turn;
  try {
    const frames = [];
    const { promise, resolve } = Promise.withResolvers();
    turn = await openCodex({
      cwd, home: join(cwd, "home"), instructions: "Test MCP", session: null,
      auth: { accessToken: "synthetic-secret", chatgptAccountId: "test" },
      onFrame: (frame) => frames.push(frame), onEnd: resolve,
    });
    turn.start("Preview it", {});
    assert.deepEqual(await promise, { failed: false });
    const uses = frames.filter((frame) => frame.message?.content[0].type === "tool_use");
    assert.deepEqual(uses.map((frame) => frame.message.content[0].name), ["mcp__doable__expose_app"]);
    assert.deepEqual(uses[0].message.content[0].input, { port: 5173, name: "Timer", command: "npm run dev" });
    const result = frames.find((frame) => frame.message?.content[0].type === "tool_result").message.content[0];
    assert.deepEqual(result, { type: "tool_result", tool_use_id: "call_1", content: "App did not listen on port 5173", is_error: true });
  } finally {
    turn?.close();
    process.env.PATH = path;
    await rm(cwd, { recursive: true, force: true });
  }
});
