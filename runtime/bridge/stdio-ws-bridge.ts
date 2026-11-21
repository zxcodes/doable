/**
 * stdio↔ws bridge: a bun sidecar that gives any line-delimited-JSON stdio harness the same
 * transport shape as `codex app-server --listen ws://… --ws-auth capability-token`.
 * Pi/Claude attachment uses native state plus a same-process inventory for channels
 * that native history cannot replay. ACP remains a transparent stdio transport.
 *
 *   bun stdio-ws-bridge.ts --port 4500 --token-file /path/token [--cwd /workspace/repo] \
 *     --harness pi -- --model anthropic/claude-sonnet-4 --session <session-id>
 *
 *   bun stdio-ws-bridge.ts --port 4500 --token-file /path/token -- \
 *     <binary> [args…]          # no --harness: the full argv comes after `--`
 *
 * - `--harness <name>` selects a built-in argv prefix; args after `--` append to it:
 *     claude → claude -p --input-format stream-json --output-format stream-json --verbose
 *              --replay-user-messages --include-partial-messages
 *     pi     → pi --mode rpc            (add --session <id> / --model <pattern> after `--`)
 *   With no --harness, the tokens after `--` are the complete spawn argv (binary first) —
 *   that is how ACP agents (e.g. `npx …` or a pinned acp binary) attach.
 * - Listens on ws://0.0.0.0:PORT; every ws TEXT message is forwarded as one stdin JSON
 *   line, every stdout line is broadcast to all connected clients. Framing is strict
 *   LF-delimited JSONL: newline-appended on write, LF-split on read, stderr inherited.
 * - Requires `Authorization: Bearer <token>` on upgrade; the token is read from
 *   --token-file. Auth env passes through untouched — the bridge never reads secrets.
 * - Child exit → clients closed and bridge exits with the same code. Client disconnects
 *   leave the child running so the DO can reconnect mid-session.
 */

import { file, serve, spawn, type ServerWebSocket } from "bun";

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const PORT = Number(arg("--port") ?? "4500");
const TOKEN_PATH = arg("--token-file");
const CWD = arg("--cwd") ?? process.cwd();
const HARNESS = arg("--harness");
const attachmentEnabled = HARNESS === "pi" || HARNESS === "claude";
const sep = process.argv.indexOf("--");
const EXTRA = sep >= 0 ? process.argv.slice(sep + 1) : [];

const PRESETS = new Map<string, string[]>([
  [
    "claude",
    [
      "claude",
      "-p",
      "--input-format",
      "stream-json",
      "--permission-prompt-tool",
      "stdio",
      "--output-format",
      "stream-json",
      "--verbose",
      "--replay-user-messages",
      "--include-partial-messages",
    ],
  ],
  // Strict JSONL RPC mode. Session persistence stays on (the default) so `--session <id>`
  // can resume later; --no-session would make sessions unresumable and must NOT be set.
  ["pi", ["pi", "--mode", "rpc"]],
]);

const preset = HARNESS ? PRESETS.get(HARNESS) : undefined;
const spawnArgv = HARNESS ? [...(preset ?? []), ...EXTRA] : EXTRA;

if (!TOKEN_PATH || !Number.isFinite(PORT) || spawnArgv.length === 0 || (HARNESS && !preset)) {
  console.error(
    "usage: bridge --port <n> --token-file <path> [--cwd dir] [--harness claude|pi] [-- harness args | full argv]",
  );
  process.exit(2);
}
const token = (await file(TOKEN_PATH).text()).trim();

const proc = spawn(spawnArgv, {
  cwd: CWD,
  stdin: "pipe",
  stdout: "pipe",
  stderr: "inherit",
});

const clients = new Set<ServerWebSocket<unknown>>();
const attaching = new Set<ServerWebSocket<unknown>>();
// The sidecar is shipped as one raw file, without application package dependencies.
// Keep JSON decoding at this transport boundary; adapters validate native payloads.
type BridgeValue = string | number | boolean | null | BridgeFrame | BridgeValue[];
interface BridgeFrame {
  [key: string]: BridgeValue;
}
const record = (value: BridgeValue | undefined): value is BridgeFrame =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const string = (value: BridgeValue | undefined): value is string => typeof value === "string";
const number = (value: BridgeValue | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);
const MAX_BUFFER_BYTES = 4 * 1024 * 1024;
/**
 * Flow control: stdout is not read further while a subscriber has this much unsent, so a burst
 * of large frames (Pi repeats an image's base64 in several events) waits for the socket instead
 * of overflowing it. Bun's own limit sits well above, so it is never reached: at that limit Bun
 * drops the connection without a Close frame, which the Task sees as 1006 (reproduced with a
 * 1.6 MB image repeated four times and a 3 s reader stall).
 */
const HIGH_WATER_BYTES = 1024 * 1024;
const SOCKET_LIMIT_BYTES = 16 * 1024 * 1024;
/** A subscriber that reads nothing for this long is closed explicitly, with a Close frame. */
const STALL_CLOSE_MS = 60_000;
/** Recent outbound frame sizes (never content), for close diagnostics. */
const recentSizes: number[] = [];
let largestFrameBytes = 0;
const noteSize = (bytes: number) => {
  recentSizes.push(bytes);
  if (recentSizes.length > 8) recentSizes.shift();
  largestFrameBytes = Math.max(largestFrameBytes, bytes);
};
const diagnose = (event: Record<string, string | number | boolean | number[]>) =>
  console.error(JSON.stringify({ type: "doable.bridge_diagnostic", ...event }));
const MAX_PENDING_LINES = 1024;
const pendingLines: string[] = [];
let pendingBytes = 0;
let droppedFrames = 0;
let gapTurnId: string | null = null;
const retain = (line: string) => {
  const bytes = Buffer.byteLength(line);
  if (pendingLines.length >= MAX_PENDING_LINES || pendingBytes + bytes > MAX_BUFFER_BYTES) {
    droppedFrames += 1;
    return;
  }
  pendingLines.push(line);
  pendingBytes += bytes;
};
// Sockets whose queued frames have not drained. Backpressure is routine on a large frame or a
// busy subscriber, and Bun bounds it with backpressureLimit. Only losing the socket before it
// drains leaves those frames unproven.
const congested = new Set<ServerWebSocket<unknown>>();
const send = (ws: ServerWebSocket<unknown>, line: string) => {
  noteSize(Buffer.byteLength(line));
  const sent = ws.send(line);
  if (sent === -1) {
    congested.add(ws);
    return;
  }
  if (sent === 0) {
    // Dropped: do not let a subscriber silently miss lifecycle evidence.
    droppedFrames += 1;
    clients.delete(ws);
    ws.close(1013, "native frame delivery uncertain; reconcile before continuing");
  }
};
const replay = (ws: ServerWebSocket<unknown>) => {
  if (droppedFrames > 0) {
    send(
      ws,
      JSON.stringify({
        type: "doable.transport_gap",
        droppedFrames,
        reason: "native frame evidence incomplete",
      }),
    );
  }
  for (const line of pendingLines) {
    send(ws, line);
    if (!clients.has(ws)) return;
  }
  pendingLines.length = 0;
  pendingBytes = 0;
  droppedFrames = 0;
};
let stdinBytes = 0;
let stdinWrites = Promise.resolve();
const writeNative = (line: string, ws: ServerWebSocket<unknown>) => {
  const nativeLine = line.endsWith("\n") ? line : `${line}\n`;
  const bytes = Buffer.byteLength(nativeLine);
  if (stdinBytes + bytes > MAX_BUFFER_BYTES) {
    ws.close(1013, "native stdin backlog full; command not admitted");
    return false;
  }
  stdinBytes += bytes;
  stdinWrites = stdinWrites.then(async () => {
    try {
      await proc.stdin.write(nativeLine);
      await proc.stdin.flush();
    } catch (error) {
      console.error("native stdin failed", error);
      ws.close(1011, "native stdin failed; command outcome unknown");
    } finally {
      stdinBytes -= bytes;
    }
  });
  return true;
};
// Only unreplayable native channels live here. No user input or approvals are retained.
let init: BridgeFrame | null = null;
let turnId: string | null = null;
let turnCount = 0;
const processId = crypto.randomUUID();
const attachments = new Map<string, ServerWebSocket<unknown>>();
const answeredRequests = new Set<string>();
const requests = new Map<string, { frame: BridgeFrame; expiresAt: number | null }>();
const snapshot = () => {
  const now = Date.now();
  for (const [id, request] of requests) {
    if (request.expiresAt !== null && request.expiresAt <= now) requests.delete(id);
  }
  return {
    type: "doable.attached",
    init,
    turnId,
    requests: Array.from(requests.values(), ({ frame, expiresAt }) => {
      const request = Object.assign({}, frame);
      if (expiresAt !== null) request.timeout = Math.max(0, expiresAt - now);
      return request;
    }),
  };
};
const broadcast = (line: string, retainWhenDetached = false) => {
  const ready = [...clients].filter((ws) => !attaching.has(ws));
  if (ready.length === 0 && HARNESS === "claude" && retainWhenDetached) retain(line);
  else for (const ws of ready) send(ws, line);
};
const observe = (line: string) => {
  if (!attachmentEnabled) return;
  let frame: BridgeFrame;
  try {
    const parsed: BridgeValue = JSON.parse(line);
    if (!record(parsed)) return;
    frame = parsed;
  } catch {
    return;
  }
  if (
    frame.type === "control_response" &&
    record(frame.response) &&
    string(frame.response.request_id) &&
    attachments.has(frame.response.request_id)
  ) {
    const ws = attachments.get(frame.response.request_id)!;
    attachments.delete(frame.response.request_id);
    const inventory = frame.response.pending_permission_requests;
    if (frame.response.subtype !== "success" || !Array.isArray(inventory)) {
      ws.close(1011, "native attachment inventory unavailable");
      return true;
    }
    requests.clear();
    const nativeIds = new Set<string>();
    for (const request of inventory) {
      if (!record(request) || !string(request.request_id)) continue;
      nativeIds.add(request.request_id);
      if (!answeredRequests.has(request.request_id))
        requests.set(request.request_id, { frame: request, expiresAt: null });
    }
    for (const id of answeredRequests) if (!nativeIds.has(id)) answeredRequests.delete(id);
    if (record(frame.response.response) && frame.response.response.session_state === "idle")
      turnId = null;
    // Restore noninteractive evidence before authoritative state. Native inventory,
    // not recorded asks, decides which permission promises are still live.
    if (init) send(ws, JSON.stringify(init));
    if (gapTurnId) send(ws, JSON.stringify({ type: "doable.turn", turnId: gapTurnId }));
    replay(ws);
    gapTurnId = null;
    send(ws, JSON.stringify(snapshot()));
    attaching.delete(ws);
    return true;
  }
  if (frame.type === "system" && frame.subtype === "init") init = frame;
  // Pi's extension records the same run identity in native history before the live
  // event. Never mint a different attachment-only identity for that run.
  if (
    HARNESS === "pi" &&
    frame.type === "entry_appended" &&
    record(frame.entry) &&
    frame.entry.customType === "doable.run" &&
    record(frame.entry.data) &&
    string(frame.entry.data.turnId)
  ) {
    turnId = frame.entry.data.state === "started" ? frame.entry.data.turnId : null;
  }
  const starts =
    (frame.type === "user" && frame.isReplay === true && frame.parent_tool_use_id == null) ||
    ((["stream_event", "assistant"].some((type) => type === frame.type) ||
      (frame.type === "control_request" &&
        record(frame.request) &&
        frame.request.subtype === "can_use_tool")) &&
      frame.parent_tool_use_id == null &&
      HARNESS === "claude");
  if (starts && turnId === null) {
    turnId = `bridge:${processId}:${++turnCount}`;
    broadcast(JSON.stringify({ type: "doable.turn", turnId }), true);
  }
  if (
    frame.type === "agent_settled" ||
    (frame.type === "result" && frame.parent_tool_use_id == null)
  ) {
    turnId = null;
    // A Pi extension dialog can be idle/concurrent with an unrelated agent run.
    // Settlement is not evidence that its native promise was cancelled.
  }
  const piDialog =
    frame.type === "extension_ui_request" &&
    ["select", "input", "editor", "confirm"].some((method) => method === frame.method);
  const claudeDialog = frame.type === "control_request";
  const id = piDialog ? frame.id : frame.request_id;
  if ((piDialog || claudeDialog) && string(id)) {
    const timeout = number(frame.timeout) && frame.timeout > 0 ? frame.timeout : null;
    const request = { frame, expiresAt: timeout === null ? null : Date.now() + timeout };
    if (answeredRequests.has(id)) return true;
    requests.set(id, request);
    if (timeout !== null)
      setTimeout(() => {
        if (requests.get(id) !== request) return;
        requests.delete(id);
        broadcast(JSON.stringify(snapshot()));
      }, timeout);
  }
  if (frame.type === "control_cancel_request" && string(frame.request_id)) {
    requests.delete(frame.request_id);
    broadcast(JSON.stringify(snapshot()));
  }
};
const server = serve({
  // containerFetch/wsConnect reaches the container interface, not its loopback device.
  // Every upgrade still requires the capability token.
  hostname: "0.0.0.0",
  port: PORT,
  fetch(req, srv) {
    if (req.headers.get("authorization") !== `Bearer ${token}`) {
      return new Response("unauthorized", { status: 401 });
    }
    if (srv.upgrade(req)) return undefined;
    return new Response("expected websocket", { status: 400 });
  },
  websocket: {
    maxPayloadLength: MAX_BUFFER_BYTES,
    backpressureLimit: SOCKET_LIMIT_BYTES,
    closeOnBackpressureLimit: false,
    open(ws) {
      clients.add(ws);
      // Claude must first fetch authoritative permission inventory. ACP has no native
      // replay; loss is explicit rather than a silent successful attachment.
      if (HARNESS === "claude") attaching.add(ws);
      else replay(ws);
    },
    message(ws, msg) {
      const line = msg instanceof Uint8Array ? new TextDecoder().decode(msg) : msg;
      if (line.length > 4 * 1024 * 1024) {
        ws.close(1009, "frame too large");
        return;
      }
      if (!attachmentEnabled) {
        writeNative(line, ws);
        return;
      }
      // One JSON record per websocket message: reject embedded lines rather than let
      // them bypass response tracking or inject a second command.
      let frame: BridgeFrame;
      try {
        const parsed: BridgeValue = JSON.parse(line);
        if (!record(parsed)) {
          ws.close(1007, "expected JSON object");
          return;
        }
        frame = parsed;
      } catch {
        ws.close(1007, "invalid JSON");
        return;
      }
      if (attachmentEnabled && frame.type === "doable.attach") {
        if (HARNESS === "claude") {
          // Pinned 2.1.296 reinitialize returns the authoritative live permission
          // inventory on the response wrapper, without inference or user input.
          const id = `doable-attach:${crypto.randomUUID()}`;
          attachments.set(id, ws);
          if (
            !writeNative(
              JSON.stringify({
                type: "control_request",
                request_id: id,
                request: { subtype: "initialize" },
              }),
              ws,
            )
          )
            attachments.delete(id);
        } else send(ws, JSON.stringify(snapshot()));
        return;
      }
      const responseId =
        frame.type === "extension_ui_response"
          ? frame.id
          : frame.type === "control_response" && record(frame.response)
            ? frame.response.request_id
            : undefined;
      if (attachmentEnabled && string(responseId)) {
        snapshot();
        if (!requests.has(responseId)) {
          send(ws, JSON.stringify(snapshot()));
          return;
        }
        if (!writeNative(line, ws)) return;
        requests.delete(responseId);
        if (HARNESS === "claude") answeredRequests.add(responseId);
        // All clients need the new inventory; a second client's answer cannot win.
        broadcast(JSON.stringify(snapshot()));
        return;
      }
      writeNative(line, ws);
    },
    drain(ws) {
      congested.delete(ws);
      releaseFlow();
    },
    close(ws, code, reason) {
      const unsent = congested.has(ws);
      diagnose({
        event: "socket_closed",
        code,
        reason: reason.slice(0, 200),
        unsentBytes: ws.getBufferedAmount(),
        congested: unsent,
        largestFrameBytes,
        recentFrameBytes: [...recentSizes],
      });
      if (congested.delete(ws)) droppedFrames += 1;
      releaseFlow();
      clients.delete(ws);
      attaching.delete(ws);
      if (clients.size === 0) gapTurnId = turnId;
      for (const [id, client] of attachments) if (client === ws) attachments.delete(id);
    },
  },
});

// stdout lines → all clients, streamed live. Both stream-json and pi RPC are LF-delimited;
// a partial tail is flushed when the process exits.
// Forward termination: an orphaned child would keep its session (and the container's CPU)
// alive with a dead stdin pipe.
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    if (proc.exitCode === null) proc.kill(sig);
    else process.exit(proc.exitCode);
  });
}

let flowWaiters: (() => void)[] = [];
const releaseFlow = () => {
  const waiters = flowWaiters;
  flowWaiters = [];
  for (const resolve of waiters) resolve();
};
/** Hold stdout while any subscriber is above the high-water mark; close one that never reads. */
const flowControl = async () => {
  let since = 0;
  for (;;) {
    const behind = [...clients].filter((ws) => ws.getBufferedAmount() > HIGH_WATER_BYTES);
    if (behind.length === 0) return;
    since ||= Date.now();
    if (Date.now() - since > STALL_CLOSE_MS) {
      for (const ws of behind) {
        diagnose({ event: "subscriber_stalled", unsentBytes: ws.getBufferedAmount() });
        clients.delete(ws);
        ws.close(1013, "subscriber stopped reading; native frames held too long");
      }
      return;
    }
    await new Promise<void>((resolve) => {
      flowWaiters.push(resolve);
      setTimeout(resolve, 1_000);
    });
  }
};

/**
 * Pi repeats a tool result's content (an image's base64 included) in tool_execution_end,
 * message_start, message_end and turn_end. PiAdapter reads none of turn_end and only the role and
 * timestamp of a non-assistant message_start, so those copies are not forwarded.
 */
const compactPiFrame = (line: string): string => {
  if (HARNESS !== "pi" || line.length < 64 * 1024) return line;
  if (!line.startsWith('{"type":"turn_end"') && !line.startsWith('{"type":"message_start"'))
    return line;
  try {
    const frame: BridgeValue = JSON.parse(line);
    if (!record(frame)) return line;
    if (frame.type === "turn_end") return JSON.stringify({ type: "turn_end" });
    const message = frame.message;
    if (frame.type !== "message_start" || !record(message) || message.role === "assistant")
      return line;
    const kept: BridgeFrame = { role: message.role ?? "unknown" };
    if (number(message.timestamp)) kept.timestamp = message.timestamp;
    return JSON.stringify({ type: "message_start", message: kept });
  } catch {
    return line;
  }
};

const deliver = (rawLine: string) => {
  const line = compactPiFrame(rawLine);
  if (!line) return;
  if (Buffer.byteLength(line) > MAX_BUFFER_BYTES) {
    droppedFrames += 1;
    for (const ws of clients)
      ws.close(1013, "native frame too large; lifecycle evidence incomplete");
    return;
  }
  if (observe(line) === true) return;
  const ready = [...clients].filter((ws) => !attaching.has(ws));
  if (ready.length > 0) {
    for (const ws of ready) send(ws, line);
    return;
  }
  // Pi replays native history. Claude cannot: retain its native output/result/usage
  // and transport responses, but never resurrect a recorded interactive promise.
  if (HARNESS === "pi") return;
  if (HARNESS === "claude") {
    try {
      const frame: BridgeValue = JSON.parse(line);
      // Pinned Claude emits complete assistant content separately from token/tool
      // input deltas. Detached deltas are disposable: retaining them can crowd out
      // settled content and falsely report a transport gap on an otherwise live turn.
      // Keep message lifecycle/usage and unknown frames; only content deltas may go.
      // observe() already captured turn identity, and ready sockets received the frame.
      if (
        record(frame) &&
        (["control_request", "control_cancel_request"].some((type) => type === frame.type) ||
          (frame.type === "stream_event" &&
            record(frame.event) &&
            frame.event.type === "content_block_delta"))
      )
        return;
    } catch {
      // Keep malformed native evidence for the adapter's diagnostic path too.
    }
  }
  retain(line);
};
const pump = (async () => {
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let discarding = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i = buf.indexOf("\n");
    while (i >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (discarding) discarding = false;
      else {
        deliver(line);
        await flowControl();
      }
      i = buf.indexOf("\n");
    }
    if (Buffer.byteLength(buf) > MAX_BUFFER_BYTES && !discarding) {
      droppedFrames += 1;
      discarding = true;
      for (const ws of clients)
        ws.close(1013, "native frame too large; lifecycle evidence incomplete");
    }
    if (discarding) buf = "";
  }
  buf += decoder.decode();
  if (!discarding) deliver(buf);
})();

const code = await proc.exited;
// A descendant can inherit stdout after the native leader exits. Do not leave Task
// looking live forever, or invent a fully drained terminal. Keep the bridge discoverable
// until the existing Processes owner cancels its group (or the pipe finally ends).
let drainTimer: ReturnType<typeof setTimeout> | undefined;
const drained = await Promise.race([
  pump.then(
    () => true,
    () => false,
  ),
  new Promise<boolean>((resolve) => {
    drainTimer = setTimeout(() => resolve(false), 1000);
  }),
]);
clearTimeout(drainTimer);
if (!drained) {
  const gap = JSON.stringify({
    type: "doable.transport_gap",
    droppedFrames: 0,
    reason: "native process exited before stdout drained; retained descendant or read failure",
  });
  console.error(gap);
  for (const ws of clients) send(ws, gap);
}
const exit = { type: "doable.process_exit", code, signal: proc.signalCode };
// Inherited stderr already belongs to the disk-backed Processes logs. Record native
// exit alongside it even when nobody is attached; do not ship raw stderr to clients.
console.error(JSON.stringify(exit));
for (const ws of clients) {
  send(ws, JSON.stringify(exit));
  ws.close(
    code === 0 ? 1000 : 1011,
    `native harness exited: code ${code}, signal ${proc.signalCode ?? "none"}`,
  );
}
clients.clear();
void server.stop();
if (!drained) await pump.catch(() => {});
process.exit(code);
