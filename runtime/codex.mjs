import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { createInterface } from "node:readline";

const assistant = (id, content) => ({ type: "assistant", message: { id, content } });
const toolUse = (id, name, input) => assistant(id, [{ type: "tool_use", id, name, input }]);
// `content` is left out where Codex reports nothing to show, so the row has no empty output.
const toolResult = (id, { content, failed = false, result } = {}) => ({
  type: "user",
  message: { content: [{ type: "tool_result", tool_use_id: id, ...(content === undefined ? {} : { content }), is_error: failed }] },
  ...(result === undefined ? {} : { tool_use_result: result }),
});
const bounded = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");

/** What a turn ends with when ChatGPT refuses the sign-in mid-turn. */
export const codexRefused = "ChatGPT refused the sign-in. Reconnect Codex in Connections.";

// Codex reports commands as `/bin/bash -lc '<script>'` (Doable's codex-0.155.1 recordings),
// quoting a ' inside as '"'"'. The script is what ran, and what the row shows and Ship's push
// detection reads.
const shellWrapper = /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh\s+-l?c\s+(?=["'])/u;
// Outside quotes these end the word (a second command or argument follows).
const wordBreak = /[\s;&|<>()]/u;

/**
 * The script inside one outer `sh|bash|zsh -c` wrapper whose argument is a single shell word of
 * quoted parts; anything else (two words, an unterminated quote, an empty script) stays as it is.
 */
export function unwrapShell(command) {
  const trimmed = command.trim();
  const prefix = shellWrapper.exec(trimmed);
  if (!prefix) return command;
  const word = trimmed.slice(prefix[0].length);
  let script = "";
  for (let index = 0; index < word.length; index++) {
    const char = word[index];
    if (char === "'") {
      // Nothing escapes inside single quotes.
      const end = word.indexOf("'", index + 1);
      if (end < 0) return command;
      script += word.slice(index + 1, end);
      index = end;
    } else if (char === '"') {
      // Inside double quotes a backslash escapes only $ ` " \ and a newline.
      let closed = false;
      for (index++; index < word.length; index++) {
        const inner = word[index];
        if (inner === '"') {
          closed = true;
          break;
        }
        const next = word[index + 1];
        if (inner === "\\" && next !== undefined && '$`"\\\n'.includes(next)) {
          if (next !== "\n") script += next;
          index++;
        } else script += inner;
      }
      if (!closed) return command;
    } else if (char === "\\") {
      const next = word[index + 1];
      if (next === undefined) return command;
      if (next !== "\n") script += next;
      index++;
    } else if (wordBreak.test(char) || char === "$" || char === "`") {
      // A second word, or an unquoted expansion ($'…', $VAR, `…`) this reader does not expand.
      return command;
    } else script += char;
  }
  return script.trim() ? script : command;
}

// Codex's file change kinds (FileUpdateChange.kind): an update with a move_path is a rename.
function changeKind(kind) {
  if (kind?.type === "update") return kind.move_path ? "rename" : "update";
  return kind?.type === "add" || kind?.type === "delete" ? kind.type : "update";
}

// Translate Codex's displayable items to the existing transcript frame vocabulary.
// Never forward raw JSON-RPC replies, account notifications, or generated image bytes.
function codexFrames(item, completed) {
  if (typeof item?.id !== "string") return [];
  const failed = item.status === "failed" || item.status === "declined";
  switch (item.type) {
    case "agentMessage":
      return completed && typeof item.text === "string"
        ? [assistant(item.id, [{ type: "text", text: item.text.slice(0, 100_000) }])]
        : [];
    case "mcpToolCall":
      return mcpFrames(item, completed);
    case "commandExecution": {
      if (typeof item.command !== "string") return [];
      const start = toolUse(item.id, "Bash", { command: unwrapShell(item.command).slice(0, 16_000) });
      if (!completed) return [start];
      const exit = Number.isInteger(item.exitCode) && item.exitCode !== 0 ? `Exit code ${item.exitCode}\n` : "";
      return [start, toolResult(item.id, {
        content: `${exit}${typeof item.aggregatedOutput === "string" ? item.aggregatedOutput.slice(-100_000) : ""}`,
        failed: item.status !== "completed",
      })];
    }
    case "fileChange": {
      if (!Array.isArray(item.changes)) return [];
      // One Claude file tool per change; the result carries Codex's kind and diff (an add's diff
      // is the new file's content), which the adapter reads instead of a Claude patch.
      return item.changes.slice(0, 100).flatMap((change, index) => {
        if (typeof change?.path !== "string" || !change.path) return [];
        const id = `${item.id}:${index}`;
        const kind = changeKind(change.kind);
        const start = toolUse(id, kind === "add" ? "Write" : "Edit", { file_path: change.path.slice(0, 4000) });
        if (!completed) return [start];
        const diff = typeof change.diff === "string" ? change.diff.slice(0, 200_000) : null;
        return [start, toolResult(id, { failed: item.status !== "completed", result: { codexChange: { kind, diff } } })];
      });
    }
    // Doable's generic rows: the same names Claude's web tools and image viewer use.
    case "webSearch": {
      if (!completed) return [];
      const action = item.action ?? {};
      const url = bounded(action.url, 4000);
      const query = bounded(action.query ?? action.queries?.[0] ?? item.query, 4000);
      if (["openPage", "findInPage"].includes(action.type) && url)
        return [toolUse(item.id, "WebFetch", { url }), toolResult(item.id)];
      return query ? [toolUse(item.id, "WebSearch", { query }), toolResult(item.id)] : [];
    }
    case "imageView": {
      const path = bounded(item.path, 4000);
      return completed && path ? [toolUse(item.id, "view_image", { path }), toolResult(item.id)] : [];
    }
    case "imageGeneration": {
      // `result` holds the image bytes; only the saved file's path is kept.
      if (!completed) return [];
      const path = bounded(item.savedPath, 4000);
      return [
        toolUse(item.id, "image_generation", path ? { path } : {}),
        toolResult(item.id, { failed: failed || Boolean(item.failure) }),
      ];
    }
    case "contextCompaction": {
      const start = toolUse(item.id, "context_compaction", {});
      return completed ? [start, toolResult(item.id)] : [start];
    }
    // Reasoning summaries have no place in Doable's transcript, as Claude's thinking has none.
    default:
      return [];
  }
}

// An mcpToolCall item (wire shape from Doable's codex-0.162.1 recordings) becomes the same
// tool_use/tool_result pair Claude journals, under Claude's mcp__<server>__<tool> name.
function mcpFrames(item, completed) {
  if (typeof item.server !== "string" || typeof item.tool !== "string") return [];
  const name = `mcp__${item.server.slice(0, 100)}__${item.tool.slice(0, 100)}`;
  const start = toolUse(item.id, name, item.arguments && typeof item.arguments === "object" ? item.arguments : {});
  if (!completed) return [start];
  const output = Array.isArray(item.result?.content)
    ? item.result.content.flatMap((part) => (part?.type === "text" && typeof part.text === "string" ? [part.text] : [])).join("\n")
    : typeof item.error?.message === "string" ? item.error.message : "";
  return [start, toolResult(item.id, {
    content: output.slice(-100_000), failed: item.status !== "completed" || item.result?.isError === true,
  })];
}

// Doable's MCP server (expose_app), as Doable stages its own servers in Codex's config:
// streamable HTTP, and its tools approved up front, so a full-access turn never waits on (or,
// under approvalPolicy never, silently declines) a tool approval. The per-boot token reaches
// app-server in an environment variable only, never argv, and is kept out of its shell tools.
const mcpTokenVariable = "DOABLE_MCP_TOKEN";
const mcpConfig = (url) => [
  `mcp_servers.doable.url=${JSON.stringify(url)}`,
  `mcp_servers.doable.bearer_token_env_var="${mcpTokenVariable}"`,
  'mcp_servers.doable.default_tools_approval_mode="approve"',
  // expose_app can wait for a reinstall before its own 30-second start.
  "mcp_servers.doable.tool_timeout_sec=300",
  `shell_environment_policy.exclude=["${mcpTokenVariable}"]`,
].flatMap((value) => ["-c", value]);

/** A Codex TurnError as the sentence the owner reads (its category is carried separately). */
function errorText(error) {
  if (!error || typeof error !== "object") return null;
  const parts = [error.message, error.additionalDetails].filter((part) => typeof part === "string" && part.trim());
  return parts.length ? [...new Set(parts)].join("\n").slice(0, 4000) : null;
}

/** The question tool's answer: the owner answers in the next message, as with Claude. */
const deferredAnswer = "The user has not answered yet and will reply in their next message. End this turn now without choosing for them.";

export async function openCodex({ cwd, home, instructions, auth, githubToken, mcp, session, onFrame, onEnd, onAuthRejected }) {
  // External ChatGPT auth is kept in the process only; no auth.json or credential env var.
  await mkdir(home, { recursive: true, mode: 0o700 });
  const child = spawn("codex", ["-c", 'cli_auth_credentials_store="file"', ...(mcp ? mcpConfig(mcp.url) : []), "app-server"], {
    cwd,
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, CODEX_HOME: home,
      ...(githubToken ? { GH_TOKEN: githubToken } : {}),
      ...(mcp ? { [mcpTokenVariable]: mcp.token } : {}),
    },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const lines = createInterface({ input: child.stdout });
  const pending = new Map();
  const sentTools = new Set();
  let id = 0;
  let turnId;
  let threadId;
  let streamingId;
  let stopped = false;
  let started = false;
  let closed = false;
  let closedWith;
  let plans = 0;
  // The last error Codex will not retry, for a turn that completes without its own error.
  let lastError;
  // Whether this process refused app-server a refreshed token during the turn.
  let refusedRefresh = false;
  // Usage windows by limit and window name; sparse updates merge.
  const windows = new Map();
  function close(outcome) {
    if (closed) return;
    closed = true;
    closedWith = outcome;
    lines.close();
    child.kill();
    for (const finish of pending.values()) finish();
    if (started) onEnd(outcome);
  }
  const disconnected = () => close({ error: "Codex disconnected. The message was not replayed." });
  child.on("error", disconnected);
  child.once("close", disconnected);
  child.stdin.on("error", disconnected);
  const send = (frame) => child.stdin.write(`${JSON.stringify(frame)}\n`);
  // A JSON-RPC error rejects with app-server's own message (never shown for login, whose text
  // can reflect the credential); a reply without either is a generic failure.
  const request = (method, params) => new Promise((resolve, reject) => {
    if (closed) { reject(new Error("Codex is disconnected")); return; }
    const requestId = ++id;
    const timer = setTimeout(disconnected, 20_000);
    pending.set(requestId, (reply) => {
      clearTimeout(timer);
      pending.delete(requestId);
      if (reply?.result !== undefined) resolve(reply.result);
      else {
        const message = typeof reply?.error?.message === "string" ? reply.error.message.slice(0, 4000) : "";
        reject(Object.assign(new Error(`Codex ${method} failed`), { rpcMessage: message }));
      }
    });
    send({ id: requestId, method, params });
  });
  function interrupt() {
    if (stopped) return;
    stopped = true;
    if (turnId) sendInterrupt();
  }
  const sendInterrupt = () => void request("turn/interrupt", { threadId, turnId }).catch(disconnected);
  const stream = (event) => onFrame({ type: "stream_event", event });
  // Only the web refreshes the credential. When app-server's token is rejected mid-turn, it
  // gets the newest access token the web has handed this sandbox since, never a refresh token.
  // `auth` may be a getter so later sends can supply that newer token.
  const currentAuth = () => (typeof auth === "function" ? auth() : auth);
  let issuedToken = currentAuth()?.accessToken;
  function answerRefresh(requestId) {
    const latest = currentAuth();
    if (!latest?.accessToken || latest.accessToken === issuedToken) {
      refusedRefresh = true;
      send({ id: requestId, error: { code: -32603, message: "ChatGPT credential refresh failed" } });
      return;
    }
    issuedToken = latest.accessToken;
    send({ id: requestId, result: { accessToken: latest.accessToken, chatgptAccountId: latest.chatgptAccountId } });
  }
  // Every frame of one tool, in order; a tool already journaled is not started twice.
  function emit(frames) {
    for (const display of frames) {
      const block = display.message.content[0];
      if (block.type === "tool_use") {
        if (sentTools.has(block.id)) continue;
        sentTools.add(block.id);
      }
      onFrame(display);
    }
  }
  // request_user_input (enabled by features.default_mode_request_user_input, as in Doable)
  // shows as Claude's AskUserQuestion card. The answer tells Codex the owner replies in the next
  // message, so the turn ends and the card's answer becomes that message.
  function answerQuestion(requestId, params) {
    const questions = Array.isArray(params?.questions)
      ? params.questions.slice(0, 20).filter((question) => typeof question?.id === "string" && typeof question.question === "string" && question.question)
      : [];
    if (params?.threadId === threadId && started && questions.length) {
      const toolId = `question:${typeof params.itemId === "string" ? params.itemId.slice(0, 200) : requestId}`;
      emit([
        toolUse(toolId, "AskUserQuestion", {
          questions: questions.map((question) => {
            const options = (Array.isArray(question.options) ? question.options : []).slice(0, 20).flatMap((option) => {
              const label = bounded(option?.label, 500);
              if (!label) return [];
              const description = bounded(option.description, 2000);
              return [description ? { label, description } : { label }];
            });
            const prompt = { question: question.question.slice(0, 4000), options, multiSelect: false };
            const header = bounded(question.header, 200);
            return header ? { ...prompt, header } : prompt;
          }),
        }),
        toolResult(toolId),
      ]);
    }
    send({ id: requestId, result: { answers: Object.fromEntries(questions.map((question) => [question.id, { answers: [deferredAnswer] }])) } });
  }
  // A usage-limit failure is Claude's rejected rate_limit_event, which /status reports as the
  // provider limit until it resets. Only the failure counts: a window at 100% on a turn that
  // still completed (another model's bucket, overage) does not limit the thread. Windows as in
  // Doable's quotaFromCodexSnapshot: rateLimitsByLimitId, when sent, sits beside rateLimits.
  function observeWindows(snapshot) {
    const byLimit = snapshot?.rateLimitsByLimitId;
    const buckets = byLimit && typeof byLimit === "object"
      ? Object.entries(byLimit)
      : [[snapshot?.rateLimits?.limitId ?? "codex", snapshot?.rateLimits]];
    for (const [limitId, limit] of buckets) {
      for (const name of ["primary", "secondary"]) {
        const window = limit?.[name];
        if (!window || !Number.isFinite(window.usedPercent)) continue;
        windows.set(`codex:${String(limitId).slice(0, 80)}:${name}`, window);
      }
    }
  }
  /** Journals the spent windows' resets (or the fullest window's); false when none is known. */
  function reportLimits() {
    const now = Date.now() / 1000;
    const live = [...windows].filter(([, window]) => Number.isInteger(window.resetsAt) && window.resetsAt > now && window.resetsAt <= 253402300799);
    const spent = live.filter(([, window]) => window.usedPercent >= 100);
    const fullest = Math.max(...live.map(([, window]) => window.usedPercent));
    const limited = spent.length ? spent : live.filter(([, window]) => window.usedPercent === fullest);
    for (const [type, window] of limited) {
      onFrame({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: window.resetsAt, rateLimitType: type } });
    }
    return limited.length > 0;
  }
  function finishTurn(turn) {
    const status = turn?.status;
    if (status === "interrupted") {
      onFrame({ type: "result", subtype: "error", is_error: true, terminal_reason: "aborted_streaming" });
      close({ stopped: true });
      return;
    }
    if (status === "completed") {
      onFrame({ type: "result", subtype: "success", is_error: false });
      close({ failed: false });
      return;
    }
    const error = turn?.error ?? lastError;
    const info = typeof error?.codexErrorInfo === "string" ? error.codexErrorInfo : undefined;
    // With a known reset the turn reads as the provider limit (the stage says when it resets);
    // without one it fails with Codex's own sentence, so the owner always sees why.
    const limitShown = info === "usageLimitExceeded" && reportLimits();
    // ChatGPT refused the sign-in, or failed without a category after this sandbox had no newer
    // token to offer for a refresh.
    const refused = info === "unauthorized" || (refusedRefresh && error?.codexErrorInfo == null);
    if (refused) onAuthRejected?.(issuedToken);
    const message = refused ? codexRefused : (errorText(error) ?? "Codex ended the turn with an error.");
    const apiStatus = limitShown ? 429 : info === "unauthorized" ? 401 : undefined;
    onFrame({
      type: "result", subtype: "error", is_error: true, errors: [message],
      ...(apiStatus ? { api_error_status: apiStatus } : {}),
      ...(error?.codexErrorInfo == null ? {} : { codex_error_info: info ?? "other" }),
    });
    close(refused || (info === "usageLimitExceeded" && !limitShown) ? { failed: true, error: message } : { failed: true });
  }
  lines.on("line", (line) => {
    if (line.length > 4 * 1024 * 1024) return;
    let frame;
    try { frame = JSON.parse(line); } catch { return; }
    if (!frame || typeof frame !== "object") return;
    if (frame.id !== undefined) {
      if (frame.method === "account/chatgptAuthTokens/refresh") answerRefresh(frame.id);
      else if (frame.method === "item/tool/requestUserInput") answerQuestion(frame.id, frame.params);
      else if (frame.method) {
        // Full-access turns use approvalPolicy never, so no other server request is expected.
        send({ id: frame.id, error: { code: -32601, message: "Request not supported" } });
      } else pending.get(frame.id)?.(frame);
      return;
    }
    // Account notifications name no thread.
    if (frame.method === "account/rateLimits/updated") {
      observeWindows(frame.params);
      return;
    }
    if (!started || frame.params?.threadId !== threadId) return;
    if (frame.method === "turn/started") {
      turnId = frame.params.turn?.id;
      if (stopped && turnId) sendInterrupt();
    }
    if (frame.method === "error" && frame.params.willRetry !== true) {
      lastError = frame.params.error;
    }
    if (frame.method === "item/agentMessage/delta") {
      const { itemId, delta } = frame.params;
      if (typeof itemId !== "string" || typeof delta !== "string") return;
      if (streamingId !== itemId) {
        streamingId = itemId;
        stream({ type: "message_start", message: { id: itemId } });
        stream({ type: "content_block_start", index: 0, content_block: { type: "text" } });
      }
      stream({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: delta } });
    }
    // Each update_plan call is the whole plan (Doable's codex-0.162.1 plan.jsonl), journaled
    // as Claude's TodoWrite so the checklist and voice read it unchanged.
    if (frame.method === "turn/plan/updated" && Array.isArray(frame.params.plan)) {
      const statuses = { pending: "pending", inProgress: "in_progress", completed: "completed" };
      const todos = frame.params.plan.slice(0, 100).flatMap((step) =>
        typeof step?.step === "string" && step.step && statuses[step.status]
          ? [{ content: step.step.slice(0, 2000), status: statuses[step.status], activeForm: step.step.slice(0, 2000) }]
          : []);
      // An emptied plan leaves the last checklist shown rather than a checklist of nothing.
      if (todos.length) {
        const planId = `plan:${++plans}`;
        emit([toolUse(planId, "TodoWrite", { todos }), toolResult(planId)]);
      }
    }
    if (frame.method === "item/started" || frame.method === "item/completed") {
      emit(codexFrames(frame.params.item, frame.method === "item/completed"));
    }
    if (frame.method === "turn/completed") finishTurn(frame.params.turn);
  });
  try {
    await request("initialize", { clientInfo: { name: "doable", version: "1" }, capabilities: { experimentalApi: true } });
    send({ method: "initialized" });
    await request("account/login/start", { type: "chatgptAuthTokens", ...currentAuth() });
    const config = {
      cwd, approvalPolicy: "never", sandbox: "danger-full-access", developerInstructions: instructions,
      config: { "features.default_mode_request_user_input": true },
    };
    // A thread whose rollout was never written (it failed before its first turn saved one)
    // cannot resume; it starts over, and the caller saves the new thread (Doable's fallback).
    const resumed = session
      ? await request("thread/resume", { ...config, threadId: session, excludeTurns: true }).catch((error) => {
          if (error.rpcMessage?.startsWith("no rollout found for thread id ")) return null;
          throw error;
        })
      : null;
    const opened = resumed ?? await request("thread/start", config);
    threadId = opened.thread?.id;
    if (typeof threadId !== "string") throw new Error("Codex did not open a thread");
    return {
      threadId,
      interrupt,
      close,
      start(prompt, choice) {
        started = true;
        // app-server can exit after the thread opened and before this call: the turn still ends.
        if (closed) {
          onEnd(closedWith ?? { error: "Codex disconnected. The message was not replayed." });
          return;
        }
        void request("turn/start", {
          threadId, input: [{ type: "text", text: prompt, text_elements: [] }],
          approvalPolicy: "never", sandboxPolicy: { type: "dangerFullAccess" },
          ...(choice.model ? { model: choice.model, effort: choice.effort ?? null } : {}),
        }).catch((error) => {
          if (closed) return;
          // app-server refused the turn (an unknown model, say): end it with what it said.
          if (!error.rpcMessage) {
            disconnected();
            return;
          }
          onFrame({ type: "result", subtype: "error", is_error: true, errors: [error.rpcMessage] });
          close({ failed: true });
        });
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}
