# Doable chat sandbox

Build the self-contained ARM64 chat image and run the checks from the repository root:

```bash
docker build --platform linux/arm64 -f runtime/Dockerfile.chat -t doable-runtime:agent-chat runtime
bash runtime/check.sh
```

See [local setup](../infra/local/README.md) for the Docker launcher and credentials. In production, `infra/demo/deploy.sh` pushes the same image to ECR as `doable-chat`, and the web runs each thread as one ECS Fargate task with its workspace on a per-thread EFS access point.

The image (`node:24-bookworm-slim` with Bun 1.4.4) runs Claude Code 2.1.330 (`@anthropic-ai/claude-code`) through the stdio-to-WebSocket bridge or Codex 0.169.0 (`@openai/codex`) through app-server; both versions are pinned in `Dockerfile.chat`, and the production web image is built on this image so model discovery runs the same CLIs. Claude runs on `CLAUDE_CODE_OAUTH_TOKEN`: the server token the sandbox starts with (`doable/claude` on Fargate, `.amp/in/claude-token` locally), or the owner's pasted `claude setup-token` token, which the web hands over in memory through `/claude-auth` and sends. Codex runs on the owner's ChatGPT access token, handed over in memory through `/codex-auth` and sends; the refresh token never enters the sandbox. No model is reached through AWS. Each thread has its own sandbox and workspace. An empty `/mnt/workspace/chat/app` starts with the React/Vite template, `node_modules` symlinked to the image's preinstalled starter, and a seed Git commit. Existing workspaces are not overwritten.

Both agents start the dev server on port 5173 through the runtime's `expose_app` MCP tool (`mcp__doable__expose_app`), which writes its output to `/mnt/workspace/chat/preview.log`, saves the command in `/mnt/workspace/chat/exposed-app.json` and journals an `exposed-app` record. On boot the runtime restarts that command, running `npm install` first when the app's `package-lock.json` differs from the image starter's. Claude gets the server in its `--mcp-config`. Codex app-server is started with `-c mcp_servers.doable.*` overrides (streamable HTTP `url`, `bearer_token_env_var="DOABLE_MCP_TOKEN"`, `default_tools_approval_mode="approve"` so a full-access turn never waits on a tool approval, `tool_timeout_sec=300`) and `shell_environment_policy.exclude=["DOABLE_MCP_TOKEN"]`, so the token is in app-server's environment only, never its argv or its shell tools. Codex's `mcpToolCall` items journal as the same `tool_use`/`tool_result` frames as Claude's call. If the tool is unavailable, the agent starts the server itself (Codex detaches it with `setsid` so it outlives the turn); such a server stops when the sandbox sleeps. Both agents are told to start any other long-lived process detached with `setsid` too, since Codex's command tools end with its turn.

`codex.mjs` journals Codex's other events as the Claude frames the web reads (see [the contract](../CONTRACT.md)): unwrapped shell commands, file changes with their kind and diff, plan updates as `TodoWrite`, `request_user_input` as `AskUserQuestion` (answered at once so the owner replies in the next message), web searches, images and compaction as tool rows, and turn errors and spent usage windows as Claude's result and `rate_limit_event`, so `/status` reports a Codex usage limit as it does Claude's. A thread whose saved rollout is missing starts again, and a sign-in ChatGPT refuses mid-turn ends the turn asking to reconnect and is reported as `codexRejected`.

The runtime exits after `DOABLE_IDLE_MS` without use (the web sets it from `DOABLE_THREAD_IDLE_MS`, default one hour); with an empty journal it exits after at most ten minutes. Without `DOABLE_IDLE_MS` it never exits on its own. A prompt queued before the sandbox stopped is sent once recovery ends. Claude frames over 256 KiB are compacted by `frames.mjs` (image bytes dropped, tool output cut to its last 64 KiB) instead of dropped. Turns do not automatically build, publish, commit, or push.

## Internal HTTP API

Only the trusted web relay should call the sandbox API, on port 8080. All endpoints except `GET /ping` require the sandbox bearer.

- `POST /messages` sends, edits, removes, or stops a prompt. Send and edit take an optional `model` and `effort`, applied between turns, and optional attachment references. The relay adds the stored agent and in-memory Codex access for Codex sends and edits. The runtime can hold one editable prompt behind an active turn; it never journals the access token.
- `PUT /attachments/<message>/<file>` stages one attachment's bytes under `/mnt/workspace/chat/attachments`, outside the app checkout. It refuses overwrites and symlinks.
- `GET /events?after=N` replays the durable transcript, sends `event: ready` with `{}` without advancing the cursor, and streams live records.
- `GET /status` reports turn status, the provider limit if active, the last refused Claude or ChatGPT token by digest (`claudeRejected`, `codexRejected`), and the candidate GitHub origin and local `HEAD`, plus what the web weighs when it must free a slot: `active`, `queued`, `empty`, `idleMs` (since the last chat use), `viewers`, `journalIdleMs` (since the last journal record or boot) and `previewIdleMs` (since the last preview lease, or null). It does not verify a push or report preview health.
- `POST /claude-auth` tells the runtime which Claude token to use: `{ token, since }` (the owner's), `{ token: null }` (the server token) or `{ rejected: true }` (hold Claude prompts). It is applied to the next Claude process; a running turn keeps its token.
- `POST /retire` asks an idle sandbox to exit so the web can start another: 409 `{ blocker: "turn" | "queue" | "request" }` while one is in progress, else 202, after which every request answers 503 and the runtime exits.
- `POST /codex-auth` hands over in-memory ChatGPT access (`{ accessToken, chatgptAccountId }`) without a prompt. The web sends it when a Codex thread's event stream opens, so a Codex prompt queued before a restart (it waits for access instead of failing) is sent. A prompt still waiting ten minutes later fails with a journaled error so the sandbox can idle out.
- `POST /github` accepts the authorized owner's token in memory for GitHub tools inside the sandbox.
- `GET /preview` checks whether the sandbox serves HTTP on port 5173. Preview content reaches the browser through a separate loopback origin locally and through the preview gateway in production.
- `GET /files?tree` reads a bounded recursive listing. `GET /files?path=…&read` reads one bounded text file. Without `tree` or `read`, the endpoint lists immediate children.
- `GET /changes` compares tracked and untracked work with `HEAD` via a temporary Git index without staging edits in the real index.
- `GET /terminal` reads up to 64 KiB of the dev-server log. It does not execute commands or attach to a shell.
- `POST /mcp` is the agents' MCP endpoint for `expose_app` (Claude and Codex). It accepts only the per-boot MCP token, never the sandbox bearer.
- `GET /ping` answers `ok` without a bearer, for liveness.
- `POST /preview-lease` marks the preview as in use for idle exit. It is not chat use, so an open preview never protects a sandbox from retirement. The production gateway calls it every 20 seconds while a preview response or HMR socket is open.

Private POST bodies are at most 64 KiB (attachments excepted), counted as they stream when there is no `content-length`. Bearers are compared in constant time. A torn final journal line from a crash mid-append is skipped on replay and ended at boot. On SIGTERM the runtime finishes the journal appends in flight and exits.

See [the contract](../CONTRACT.md) for the runtime boundary. Use only trusted prompts and source; native tools and generated programs are not isolated from credentials inside the sandbox.
