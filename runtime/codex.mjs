import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { createInterface } from "node:readline";

const assistant = (id, content) => ({ type: "assistant", message: { id, content } });

// Translate Codex's displayable items to the existing transcript frame vocabulary.
// Never forward raw JSON-RPC replies, account notifications, or error details.
function codexFrames(item, completed) {
  if (typeof item?.id !== "string") return [];
  if (item.type === "agentMessage" && completed && typeof item.text === "string")
    return [assistant(item.id, [{ type: "text", text: item.text.slice(0, 100_000) }])];
  if (item.type === "mcpToolCall") return mcpFrames(item, completed);
  const command = item.type === "commandExecution" && typeof item.command === "string";
  const changes = item.type === "fileChange" && Array.isArray(item.changes);
  if (!command && !changes) return [];
  const tools = command
    ? [{ id: item.id, name: "Bash", input: { command: item.command.slice(0, 16_000) } }]
    : item.changes.slice(0, 100).flatMap((change, index) => typeof change.path === "string"
      ? [{ id: `${item.id}:${index}`, name: "Edit", input: { file_path: change.path }, diff: change.diff }]
      : []);
  return tools.flatMap(({ id, name, input, diff }) => {
    const start = assistant(id, [{ type: "tool_use", id, name, input }]);
    if (!completed) return [start];
    const output = command ? item.aggregatedOutput : diff;
    const result = {
      type: "user",
      message: { content: [{
        type: "tool_result", tool_use_id: id,
        content: `${command && Number.isInteger(item.exitCode) && item.exitCode !== 0 ? `Exit code ${item.exitCode}\n` : ""}${typeof output === "string" ? output.slice(-100_000) : ""}`,
        is_error: item.status !== "completed",
      }] },
    };
    return [start, result];
  });
}

// An mcpToolCall item (wire shape from Doable's codex-0.162.1 recordings) becomes the same
// tool_use/tool_result pair Claude journals, under Claude's mcp__<server>__<tool> name.
function mcpFrames(item, completed) {
  if (typeof item.server !== "string" || typeof item.tool !== "string") return [];
  const name = `mcp__${item.server.slice(0, 100)}__${item.tool.slice(0, 100)}`;
  const input = item.arguments && typeof item.arguments === "object" ? item.arguments : {};
  const start = assistant(item.id, [{ type: "tool_use", id: item.id, name, input }]);
  if (!completed) return [start];
  const text = Array.isArray(item.result?.content)
    ? item.result.content.flatMap((part) => (part?.type === "text" && typeof part.text === "string" ? [part.text] : [])).join("\n")
    : typeof item.error?.message === "string" ? item.error.message : "";
  return [start, {
    type: "user",
    message: { content: [{
      type: "tool_result", tool_use_id: item.id, content: text.slice(-100_000),
      is_error: item.status !== "completed" || item.result?.isError === true,
    }] },
  }];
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

export async function openCodex({ cwd, home, instructions, auth, githubToken, mcp, session, onFrame, onEnd }) {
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
  const request = (method, params) => new Promise((resolve, reject) => {
    if (closed) { reject(new Error("Codex is disconnected")); return; }
    const requestId = ++id;
    const timer = setTimeout(disconnected, 20_000);
    pending.set(requestId, (reply) => {
      clearTimeout(timer);
      pending.delete(requestId);
      if (reply?.result !== undefined) resolve(reply.result);
      else reject(new Error(`Codex ${method} failed`));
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
      send({ id: requestId, error: { code: -32603, message: "ChatGPT credential refresh failed" } });
      return;
    }
    issuedToken = latest.accessToken;
    send({ id: requestId, result: { accessToken: latest.accessToken, chatgptAccountId: latest.chatgptAccountId } });
  }
  lines.on("line", (line) => {
    if (line.length > 4 * 1024 * 1024) return;
    let frame;
    try { frame = JSON.parse(line); } catch { return; }
    if (!frame || typeof frame !== "object") return;
    if (frame.id !== undefined) {
      if (frame.method === "account/chatgptAuthTokens/refresh") answerRefresh(frame.id);
      else if (frame.method) {
        // Full-access turns use approvalPolicy never, so no other server request is expected.
        send({ id: frame.id, error: { code: -32601, message: "Request not supported" } });
      } else pending.get(frame.id)?.(frame);
      return;
    }
    if (!started || frame.params?.threadId !== threadId) return;
    if (frame.method === "turn/started") {
      turnId = frame.params.turn?.id;
      if (stopped && turnId) sendInterrupt();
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
    if (frame.method === "item/started" || frame.method === "item/completed") {
      for (const display of codexFrames(frame.params.item, frame.method === "item/completed")) {
        const block = display.message.content[0];
        if (block.type === "tool_use") {
          if (sentTools.has(block.id)) continue;
          sentTools.add(block.id);
        }
        onFrame(display);
      }
    }
    if (frame.method === "turn/completed") {
      const status = frame.params.turn?.status;
      const failed = status !== "completed";
      const interrupted = status === "interrupted";
      onFrame({
        type: "result", subtype: failed ? "error" : "success", is_error: failed,
        ...(interrupted ? { terminal_reason: "aborted_streaming" } : failed ? { errors: ["Codex ended the turn with an error."] } : {}),
      });
      close(interrupted ? { stopped: true } : { failed });
    }
  });
  try {
    await request("initialize", { clientInfo: { name: "doable", version: "1" }, capabilities: { experimentalApi: true } });
    send({ method: "initialized" });
    await request("account/login/start", { type: "chatgptAuthTokens", ...currentAuth() });
    const config = { cwd, approvalPolicy: "never", sandbox: "danger-full-access", developerInstructions: instructions };
    const opened = session
      ? await request("thread/resume", { ...config, threadId: session, excludeTurns: true })
      : await request("thread/start", config);
    threadId = opened.thread?.id;
    if (typeof threadId !== "string") throw new Error("Codex did not open a thread");
    return {
      threadId,
      interrupt,
      close,
      start(text, choice) {
        started = true;
        // app-server can exit after the thread opened and before this call: the turn still ends.
        if (closed) {
          onEnd(closedWith ?? { error: "Codex disconnected. The message was not replayed." });
          return;
        }
        void request("turn/start", {
          threadId, input: [{ type: "text", text, text_elements: [] }],
          approvalPolicy: "never", sandboxPolicy: { type: "dangerFullAccess" },
          ...(choice.model ? { model: choice.model, effort: choice.effort ?? null } : {}),
        }).catch(disconnected);
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}
