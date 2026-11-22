import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { codexRefused, openCodex, unwrapShell } from "./codex.mjs";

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

// A fake app-server: `body` runs for each request line with `id, method, params, send` and the
// thread/turn ids `at`. It answers every client request itself, so a fixture only adds frames.
async function runCodex(body, options = {}) {
  const cwd = await mkdtemp(join(tmpdir(), "doable-codex-test-"));
  const path = process.env.PATH;
  const fixture = `#!${process.execPath}
const { createInterface } = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
const at = { threadId: 'thread-1', turnId: 'turn-1' };
const item = (method, item) => send({ method, params: { ...at, item } });
const done = (status, error = null) => send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status, error } } });
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params, result, error } = JSON.parse(line);
  ${body}
});`;
  await writeFile(join(cwd, "codex"), fixture, { mode: 0o700 });
  process.env.PATH = `${cwd}:${path}`;
  const frames = [];
  const rejected = [];
  let turn;
  try {
    const { promise, resolve } = Promise.withResolvers();
    turn = await openCodex({
      cwd, home: join(cwd, "home"), instructions: "Test", session: options.session ?? null,
      auth: options.auth ?? { accessToken: "synthetic-secret", chatgptAccountId: "test" },
      onFrame: (frame) => frames.push(frame), onEnd: resolve, onAuthRejected: (token) => rejected.push(token),
    });
    const { threadId } = turn;
    turn.start("Build it", options.choice ?? {});
    const outcome = await promise;
    return { frames, outcome, threadId, rejected };
  } finally {
    turn?.close();
    process.env.PATH = path;
    await rm(cwd, { recursive: true, force: true });
  }
}
// Answers every client request: thread/start and thread/resume open thread-1.
const answer = `if (id !== undefined && method) send({ id, result: method.startsWith('thread/') ? { thread: { id: 'thread-1' } } : {} });`;
const uses = (frames) => frames.flatMap((frame) => (frame.message?.content[0].type === "tool_use" ? [frame.message.content[0]] : []));
const results = (frames) => frames.flatMap((frame) => (frame.message?.content[0].type === "tool_result" ? [frame] : []));

test("unwraps one outer shell wrapper, keeping its quoting, and leaves anything else alone", () => {
  assert.equal(unwrapShell("/bin/bash -lc 'git push -u origin main'"), "git push -u origin main");
  // Recorded in Doable's codex-0.155.1 question.jsonl and file_edit.jsonl.
  assert.equal(unwrapShell(`/bin/bash -lc "printf 'ok' > b.md"`), "printf 'ok' > b.md");
  assert.equal(unwrapShell(String.raw`/bin/bash -lc "printf 'hello\\n' > /workspace/repo/hello.md"`), String.raw`printf 'hello\n' > /workspace/repo/hello.md`);
  assert.equal(unwrapShell(String.raw`bash -lc 'echo '\''hi'\'' && git push'`), "echo 'hi' && git push");
  // Codex quotes a ' as '"'"' (Doable's codex-0.155.1 interrupt.jsonl).
  assert.equal(unwrapShell(`/bin/bash -lc 'git commit -m '"'"'Initial commit'"'"''`), "git commit -m 'Initial commit'");
  assert.equal(unwrapShell(`/bin/bash -lc "bash -lc 'npm run build'"`), "bash -lc 'npm run build'");
  // Adjacent quoted parts are one word, as the shell reads them.
  assert.equal(unwrapShell(`bash -lc "echo "x" y"`), "echo x y");
  assert.equal(unwrapShell(String.raw`zsh -c "echo \"\$HOME\" \`date\`"`), 'echo "$HOME" `date`');
  assert.equal(unwrapShell("/usr/bin/sh -lc 'cd app && npm test'"), "cd app && npm test");
  // Not a single wrapper: two quoted words, an escaped closing quote, or no wrapper at all.
  for (const command of [
    "bash -lc 'a' && rm 'b'",
    String.raw`bash -lc "echo \"`,
    "git push origin main",
    "python -c 'print(1)'",
    "/bin/bash -lc ''",
    "bash -lc 'echo a' && bash -lc 'echo b'",
    "/usr/bin/env bash -lc 'x'",
  ]) assert.equal(unwrapShell(command), command);
});

test("a Codex usage limit ends the turn with its message and journals the window's reset", { timeout: 5000 }, async () => {
  const resetsAt = Math.floor(Date.now() / 1000) + 3600;
  // account/rateLimits/updated and the ErrorNotification/TurnError shapes of app-server 0.169.0.
  const { frames, outcome } = await runCodex(`${answer}
  if (method !== 'turn/start') return;
  send({ method: 'account/rateLimits/updated', params: { rateLimits: { limitId: 'codex', primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: ${resetsAt} }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: ${resetsAt + 86400} }, rateLimitReachedType: 'rate_limit_reached' } } });
  const limit = { message: "You've hit your usage limit. Try again at 6:00 PM.", codexErrorInfo: 'usageLimitExceeded', additionalDetails: null };
  send({ method: 'error', params: { ...at, willRetry: false, error: limit } });
  done('failed', limit);`);
  assert.deepEqual(outcome, { failed: true });
  assert.deepEqual(frames.filter((frame) => frame.type === "rate_limit_event"), [
    { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt, rateLimitType: "codex:codex:primary" } },
  ]);
  assert.deepEqual(frames.at(-1), {
    type: "result", subtype: "error", is_error: true, errors: ["You've hit your usage limit. Try again at 6:00 PM."],
    api_error_status: 429, codex_error_info: "usageLimitExceeded",
  });
});

test("a usage limit with no known reset still shows Codex's sentence, and a full window alone limits nothing", { timeout: 10_000 }, async () => {
  const unknown = await runCodex(`${answer}
  if (method === 'turn/start') done('failed', { message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded' });`);
  assert.deepEqual(unknown.outcome, { failed: true, error: "You've hit your usage limit." });
  assert.equal(unknown.frames.some((frame) => frame.type === "rate_limit_event"), false);
  assert.equal(unknown.frames.at(-1).api_error_status, undefined);
  // A spent window on a turn that completed (another model's bucket) is not a limit.
  const resetsAt = Math.floor(Date.now() / 1000) + 3600;
  const full = await runCodex(`${answer}
  if (method !== 'turn/start') return;
  send({ method: 'account/rateLimits/updated', params: { rateLimits: { limitId: 'codex_spark', primary: { usedPercent: 100, resetsAt: ${resetsAt} }, secondary: null } } });
  done('completed');`);
  assert.deepEqual(full.outcome, { failed: false });
  assert.equal(full.frames.some((frame) => frame.type === "rate_limit_event"), false);
  // rateLimitsByLimitId sits beside rateLimits (Doable's CodexQuotaSnapshotSchema).
  const byLimit = await runCodex(`${answer}
  if (method !== 'turn/start') return;
  send({ method: 'account/rateLimits/updated', params: { rateLimits: { limitId: 'codex', primary: { usedPercent: 10, resetsAt: ${resetsAt} } }, rateLimitsByLimitId: { codex: { primary: { usedPercent: 100, resetsAt: ${resetsAt + 60} } } } } });
  done('failed', { message: 'Limit', codexErrorInfo: 'usageLimitExceeded' });`);
  assert.deepEqual(byLimit.frames.filter((frame) => frame.type === "rate_limit_event").map((frame) => frame.rate_limit_info.resetsAt), [resetsAt + 60]);
  assert.deepEqual(byLimit.outcome, { failed: true });
});

test("a failed Codex turn ends with its own error, or the last one it gave up on", { timeout: 10_000 }, async () => {
  const own = await runCodex(`${answer}
  if (method === 'turn/start') done('failed', { message: 'Your input exceeds the context window of this model.', codexErrorInfo: 'contextWindowExceeded', additionalDetails: 'Start a new thread.' });`);
  assert.deepEqual(own.frames.at(-1).errors, ["Your input exceeds the context window of this model.\nStart a new thread."]);
  assert.equal(own.frames.at(-1).api_error_status, undefined);
  const notified = await runCodex(`${answer}
  if (method !== 'turn/start') return;
  send({ method: 'error', params: { ...at, willRetry: true, error: { message: 'Reconnecting 1/5' } } });
  send({ method: 'error', params: { ...at, willRetry: false, error: { message: 'stream disconnected before completion', codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 502 } } } } });
  done('failed');`);
  assert.deepEqual(notified.frames.at(-1).errors, ["stream disconnected before completion"]);
  assert.equal(notified.frames.at(-1).codex_error_info, "other");
  assert.deepEqual(notified.outcome, { failed: true });
});

test("app-server refusing turn/start ends the turn with its reason, not a disconnect", { timeout: 5000 }, async () => {
  const { frames, outcome } = await runCodex(`
  if (method === 'turn/start') { send({ id, error: { code: -32600, message: 'unknown model: gpt-0' } }); return; }
  ${answer}`, { choice: { model: "gpt-0" } });
  assert.deepEqual(outcome, { failed: true });
  assert.deepEqual(frames, [{ type: "result", subtype: "error", is_error: true, errors: ["unknown model: gpt-0"] }]);
});

test("Codex commands show the script, not its shell wrapper", { timeout: 5000 }, async () => {
  // commandExecution as recorded in Doable's codex-0.155.1 command.jsonl.
  const { frames } = await runCodex(`${answer}
  if (method !== 'turn/start') return;
  const c = { type: 'commandExecution', id: 'exec-1', command: "/bin/bash -lc 'git push -u origin main'", cwd: '/mnt/workspace/chat/app', status: 'inProgress', commandActions: [{ type: 'unknown', command: 'git push -u origin main' }], aggregatedOutput: null, exitCode: null };
  item('item/started', c);
  item('item/completed', { ...c, status: 'completed', exitCode: 0, aggregatedOutput: 'main -> main', durationMs: 900 });
  done('completed');`);
  assert.deepEqual(uses(frames), [{ type: "tool_use", id: "exec-1", name: "Bash", input: { command: "git push -u origin main" } }]);
  assert.equal(results(frames)[0].message.content[0].content, "main -> main");
});

test("Codex file changes carry their kind and diff", { timeout: 5000 }, async () => {
  // FileUpdateChange of app-server 0.169.0: an add's diff is the new content.
  const { frames } = await runCodex(`${answer}
  if (method !== 'turn/start') return;
  const f = { type: 'fileChange', id: 'patch-1', status: 'inProgress', changes: [
    { path: '/mnt/workspace/chat/app/src/New.tsx', kind: { type: 'add' }, diff: 'export const a = 1;\\n' },
    { path: '/mnt/workspace/chat/app/src/App.tsx', kind: { type: 'update', move_path: null }, diff: '@@ -1,1 +1,2 @@\\n a\\n+b\\n' },
    { path: '/mnt/workspace/chat/app/src/Old.tsx', kind: { type: 'delete' }, diff: 'old\\n' },
    { path: '/mnt/workspace/chat/app/src/A.tsx', kind: { type: 'update', move_path: '/mnt/workspace/chat/app/src/B.tsx' }, diff: '' },
  ] };
  item('item/started', f);
  item('item/completed', { ...f, status: 'completed' });
  item('item/completed', { type: 'fileChange', id: 'patch-2', status: 'failed', changes: [{ path: '/mnt/workspace/chat/app/x.ts', kind: { type: 'update', move_path: null }, diff: '@@' }] });
  done('completed');`);
  assert.deepEqual(uses(frames).map(({ name, input }) => [name, input.file_path.split("/").at(-1)]), [
    ["Write", "New.tsx"], ["Edit", "App.tsx"], ["Edit", "Old.tsx"], ["Edit", "A.tsx"], ["Edit", "x.ts"],
  ]);
  assert.deepEqual(results(frames).map((frame) => [frame.tool_use_result.codexChange, frame.message.content[0].is_error]), [
    [{ kind: "add", diff: "export const a = 1;\n" }, false],
    [{ kind: "update", diff: "@@ -1,1 +1,2 @@\n a\n+b\n" }, false],
    [{ kind: "delete", diff: "old\n" }, false],
    [{ kind: "rename", diff: "" }, false],
    [{ kind: "update", diff: "@@" }, true],
  ]);
});

test("each Codex plan update journals the whole plan as Claude's TodoWrite", { timeout: 5000 }, async () => {
  // turn/plan/updated as recorded in Doable's codex-0.162.1 plan.jsonl.
  const { frames } = await runCodex(`${answer}
  if (method !== 'turn/start') return;
  send({ method: 'turn/plan/updated', params: { ...at, explanation: 'Fix the retry, then cover it', plan: [{ step: 'Reproduce the flaky retry', status: 'completed' }, { step: 'Back off and re-resolve the endpoint', status: 'inProgress' }, { step: 'Run the suite 200 times', status: 'pending' }] } });
  send({ method: 'turn/plan/updated', params: { ...at, explanation: null, plan: [{ step: 'Reproduce the flaky retry', status: 'completed' }, { step: 'Back off and re-resolve the endpoint', status: 'completed' }, { step: 'Run the suite 200 times', status: 'inProgress' }] } });
  send({ method: 'turn/plan/updated', params: { ...at, explanation: null, plan: [] } });
  done('completed');`);
  const plans = uses(frames);
  assert.deepEqual(plans.map(({ name }) => name), ["TodoWrite", "TodoWrite"]);
  assert.notEqual(plans[0].id, plans[1].id);
  assert.deepEqual(plans[1].input.todos.map(({ content, status }) => [content, status]), [
    ["Reproduce the flaky retry", "completed"], ["Back off and re-resolve the endpoint", "completed"], ["Run the suite 200 times", "in_progress"],
  ]);
  assert.deepEqual(results(frames).map((frame) => frame.message.content[0].is_error), [false, false]);
});

test("a Codex question shows as AskUserQuestion and is answered so the owner replies next", { timeout: 5000 }, async () => {
  // item/tool/requestUserInput as recorded in Doable's codex-0.155.1 question.jsonl.
  const { frames, outcome } = await runCodex(`
  if (method === 'thread/start' && params.config?.['features.default_mode_request_user_input'] !== true) process.exit(7);
  if (id === 0) {
    const answers = result?.answers?.file_name?.answers;
    if (!Array.isArray(answers) || !/next message/u.test(answers[0])) process.exit(8);
    send({ method: 'serverRequest/resolved', params: { threadId: 'thread-1', requestId: 0 } });
    done('completed');
    return;
  }
  ${answer}
  if (method !== 'turn/start') return;
  send({ method: 'item/tool/requestUserInput', id: 0, params: { ...at, itemId: 'call_TIVf', questions: [{ id: 'file_name', header: 'File name', question: 'What should the new file be named?', isOther: true, isSecret: false, options: [{ label: 'a.md', description: 'Create a.md with content ok.' }, { label: 'b.md', description: 'Create b.md with content ok.' }] }], isBlocking: false, autoResolutionMs: null } });`);
  assert.deepEqual(outcome, { failed: false });
  assert.deepEqual(uses(frames), [{
    type: "tool_use", id: "question:call_TIVf", name: "AskUserQuestion",
    input: { questions: [{
      question: "What should the new file be named?", header: "File name", multiSelect: false,
      options: [{ label: "a.md", description: "Create a.md with content ok." }, { label: "b.md", description: "Create b.md with content ok." }],
    }] },
  }]);
  assert.equal(results(frames)[0].message.content[0].is_error, false);
});

test("Codex web searches, images and compaction get rows; reasoning and image bytes do not", { timeout: 5000 }, async () => {
  // ThreadItem shapes of app-server 0.169.0; imageView as recorded in codex-0.162.1 native-media.
  const { frames } = await runCodex(`${answer}
  if (method !== 'turn/start') return;
  item('item/started', { type: 'webSearch', id: 'ws-1', query: '', action: null });
  item('item/completed', { type: 'webSearch', id: 'ws-1', query: 'vite tailwind setup', action: { type: 'search', query: 'vite tailwind setup', queries: null } });
  item('item/completed', { type: 'webSearch', id: 'ws-2', query: '', action: { type: 'openPage', url: 'https://vite.dev/guide/' } });
  item('item/completed', { type: 'imageView', id: 'view-1', path: '/tmp/common-home.png' });
  item('item/completed', { type: 'imageGeneration', id: 'ig-1', status: 'completed', revisedPrompt: 'a logo', result: 'iVBORw0KGgo-synthetic-bytes', savedPath: '/mnt/workspace/chat/codex/generated/logo.png' });
  item('item/started', { type: 'contextCompaction', id: 'compact-1' });
  item('item/completed', { type: 'contextCompaction', id: 'compact-1' });
  item('item/completed', { type: 'reasoning', id: 'rs-1', summary: ['**Planning the build**'], content: ['private'] });
  done('completed');`);
  assert.deepEqual(uses(frames).map(({ name, input }) => [name, input]), [
    ["WebSearch", { query: "vite tailwind setup" }],
    ["WebFetch", { url: "https://vite.dev/guide/" }],
    ["view_image", { path: "/tmp/common-home.png" }],
    ["image_generation", { path: "/mnt/workspace/chat/codex/generated/logo.png" }],
    ["context_compaction", {}],
  ]);
  assert.equal(results(frames).length, 5);
  assert.doesNotMatch(JSON.stringify(frames), /synthetic-bytes|Planning the build|private/u);
});

test("a saved Codex thread without a rollout starts a new thread instead of failing every turn", { timeout: 10_000 }, async () => {
  // thread/resume's error for a missing rollout, as Doable recorded it on 0.162.1.
  const missing = await runCodex(`
  if (method === 'thread/resume') { send({ id, error: { code: -32600, message: 'no rollout found for thread id ' + params.threadId } }); return; }
  if (method === 'thread/start') { send({ id, result: { thread: { id: 'thread-1' } } }); return; }
  ${answer}
  if (method === 'turn/start') done('completed');`, { session: "thread-lost" });
  assert.equal(missing.threadId, "thread-1");
  assert.deepEqual(missing.outcome, { failed: false });
  // Any other resume failure is not a missing thread: it still fails, keeping the saved id.
  await assert.rejects(runCodex(`
  if (method === 'thread/resume') { send({ id, error: { code: -32600, message: 'thread is busy' } }); return; }
  if (method === 'thread/start') process.exit(9);
  ${answer}`, { session: "thread-busy" }), /thread\/resume failed/u);
});

test("ChatGPT refusing the sign-in mid-turn asks to reconnect and names the refused token", { timeout: 5000 }, async () => {
  // ChatgptAuthTokensRefresh request, then the turn's TurnError with codexErrorInfo unauthorized.
  const { frames, outcome, rejected } = await runCodex(`
  if (id === 'refresh-1') { if (!error) process.exit(10); done('failed', { message: 'unexpected status 401 Unauthorized', codexErrorInfo: 'unauthorized' }); return; }
  ${answer}
  if (method !== 'turn/start') return;
  send({ id: 'refresh-1', method: 'account/chatgptAuthTokens/refresh', params: { reason: 'unauthorized', previousAccountId: 'test' } });`);
  assert.deepEqual(outcome, { failed: true, error: codexRefused });
  assert.deepEqual(rejected, ["synthetic-secret"]);
  assert.deepEqual(frames.at(-1), {
    type: "result", subtype: "error", is_error: true, errors: [codexRefused], api_error_status: 401, codex_error_info: "unauthorized",
  });
  assert.equal(codexRefused, "ChatGPT refused the sign-in. Reconnect Codex in Connections.");
  // A refused refresh followed by an unrelated failure (a dropped connection) is that failure.
  const dropped = await runCodex(`
  if (id === 'refresh-1') { done('failed', { message: 'stream closed', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 502 } } }); return; }
  ${answer}
  if (method === 'turn/start') send({ id: 'refresh-1', method: 'account/chatgptAuthTokens/refresh', params: { reason: 'unauthorized', previousAccountId: 'test' } });`);
  assert.deepEqual(dropped.outcome, { failed: true });
  assert.deepEqual(dropped.rejected, []);
  assert.deepEqual(dropped.frames.at(-1).errors, ["stream closed"]);
  assert.doesNotMatch(JSON.stringify(frames), /synthetic-secret/u);
});
