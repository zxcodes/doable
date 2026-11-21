# Doable local chat sandbox

Build the self-contained ARM64 chat image and run the checks from the repository root:

```bash
docker build --platform linux/arm64 -f runtime/Dockerfile.chat -t doable-runtime:agent-chat runtime
bash runtime/check.sh
```

See [local setup](../infra/local/README.md) for the launcher and credentials. The image runs Claude Code 2.1.330 through the stdio-to-WebSocket bridge or Codex 0.169.0 through app-server. Each thread has its own container and workspace volume. An empty `/mnt/workspace/chat/app` starts with the React/Vite template, installed dependencies, and a seed Git commit. Existing workspaces are not overwritten. The agent manages the dev server on port 5173 and redirects its output to `/mnt/workspace/chat/preview.log`. Turns do not automatically build, publish, commit, or push.

## Internal HTTP API

Only the trusted web relay should call the sandbox API, on port 8080. All endpoints except `GET /ping` require the sandbox bearer.

- `POST /messages` sends, edits, removes, or stops a prompt. Send and edit take an optional `model` and `effort`, applied between turns, and optional attachment references. The relay adds the stored agent and in-memory Codex access for Codex sends and edits. The runtime can hold one editable prompt behind an active turn; it never journals the access token.
- `PUT /attachments/<message>/<file>` stages one attachment's bytes under `/mnt/workspace/chat/attachments`, outside the app checkout. It refuses overwrites and symlinks.
- `GET /events?after=N` replays the durable transcript, sends `event: ready` with `{}` without advancing the cursor, and streams live records.
- `GET /status` reports turn status, the provider limit if active, and the candidate GitHub origin and local `HEAD`. It does not verify a push or report preview health.
- `POST /github` accepts the authorized owner's token in memory for GitHub tools inside the sandbox.
- `GET /preview` checks whether the sandbox serves HTTP on port 5173. Preview content goes directly to the browser through a separate loopback origin.
- `GET /files?tree` reads a bounded recursive listing. `GET /files?path=…&read` reads one bounded text file. Without `tree` or `read`, the endpoint lists immediate children.
- `GET /changes` compares tracked and untracked work with `HEAD` via a temporary Git index without staging edits in the real index.
- `GET /terminal` reads up to 64 KiB of the dev-server log. It does not execute commands or attach to a shell.

See [the contract](../CONTRACT.md) for the runtime boundary. Use only trusted prompts and source; native tools and generated programs are not isolated from credentials inside the sandbox.
