# Doable agent-chat contract

## Local agent chat

The agent-chat runtime is a separate local entry point (`runtime/chat.mjs`). It
owns one persistent Claude Code process and one workspace per container. The
browser never owns the native process. A trusted web server must authenticate
the owner, authorize access to the project, and keep the runtime bearer value
server-only. The runtime and preview ports are separate and bound to loopback
on the Mac. GitHub auth uses `127.0.0.1`; the preview uses `localhost` so it
does not receive app cookies. Do not expose the runtime or give another user access: full-access
tool execution can read the Claude subscription token and would also be able to
read any GitHub token provided to the sandbox. Move credentials outside tool
execution before adding anyone else.

- `POST /messages` accepts `{ action: "send" | "edit", prompt }`,
  `{ action: "remove" }`, or `{ action: "stop" }`. One editable message can wait
  behind an active request. The runtime writes it to native stdin only after the
  current Claude result. Stop is a native `interrupt` control request, not a
  process kill or rollback.
- `GET /events?after=N` replays the workspace's ordered event log and then
  streams new records, independent of browser connection lifetime. Records have
  `{ index, at, kind, data }`; kinds are `message`, `frame`, `queue`, and `end`.
  Reconnection is read-only and does not resend prompts. A process failure ends
  an active request with an error rather than automatically replaying it.
- `GET /files` reads a bounded workspace listing or file (`path`, `read`).
- The private `GET /status` reports the journal-derived turn state, any active
  provider limit (`limit: { until, resumeAtReset: false }`), and the workspace's
  candidate GitHub origin and HEAD. The limit expires at `until` without
  resubmitting a turn. The web checks GitHub's public repository owner and
  default branch before showing a pushed repository.
- Before sending a message, the web can pass the allowlisted owner's GitHub
  `public_repo` token through the private `POST /github` endpoint. The runtime
  keeps it in memory and gives it to Claude's GitHub tooling, not to the browser
  or the journal. Creating and pushing a repository are ordinary agent tool
  calls, not side effects of the web relay.
- The agent starts the live preview on container port 5173 using its normal
  command tools. There is no automatic install, build, revision, commit, upload,
  or GitHub push. DynamoDB continues to own the signed-in project registry.

The local web relay at `/api/projects/$projectId/chat` serves these same actions
and events. It checks the GitHub session, the single operator allowlist, and
ownership of the requested chat project; writes also require the app origin.
The workbench relay uses the same project-to-sandbox lookup after authorization.
Each New thread gets a new project UUID, container, network, workspace volume,
runtime bearer and live preview port. Simultaneous lookup for one project
shares one startup. The runtime volume owns the append-only transcript;
DynamoDB owns project metadata. A web restart does not interrupt Claude. After
a Docker stop, the workspace and journal remain on disk; the live dev server may
need to be started again by the agent. A Docker startup failure is surfaced as a
send error, without recycling another thread's sandbox.

The original single-chat proof project remains accessible on its existing
container and volume. Old published project and turn records are left in place
but not shown in chat.

## Previous interface (disabled in local chat)

### AgentCore → web

Invoke AgentCore `DEFAULT` with `contentType: application/json`, `accept: text/event-stream`, a stable UUID `runtimeSessionId`, and `{ "prompt": "…" }`. An empty object is an operator probe, not a turn. A busy session returns HTTP 409. Each SSE record has `event: <name>` and `data: <JSON object>` with integer `serverMs`.

- `accepted`: `{ bootId }`; `workspace`: readiness information.
- `claude`: `{ frame }`, a raw Claude Code stream-json frame. The web adapter maps this to `agent: { harness: "claude", frame }` before interpreting it. The parser owns conversion to transcript items; routes do not inspect provider fields.
- `repairing`: optional nonterminal `{ error }` describing the failed build before the single retry.
- `build-output`: `{ attempt, phase, stdout, stderr, ok, truncated }` for each completed install or build phase, with bounded output tails.
- `changes`: `{ files: [{ path, status, additions, deletions, patch, truncated }], truncated }`, compared with the pre-turn working tree, including when a build fails.
- `published`: `{ url, buildMs, gitSha, revisionId, exportKey, gitTreeSha }`. `url` is an immutable CloudFront preview; the trusted web server reads the exact private export key and verifies its Git tree before publishing. The legacy spike may send `sourceHash`; the Doable runtime does not.
- `failed`: `{ error }`. An edit ending without `published` or `failed` is a transport failure.

The current harness is Claude Code authenticated with the trusted operator's subscription. Without its local secret file, edits fail closed; there is no Bedrock model path. No client-selected model or credentials. GitHub credentials are never sent to the runtime.

For trusted workspace inspection, invoke the same session with `{ op: "list", path: "" }` or `{ op: "read", path: "src/main.jsx" }`. The runtime sends one `files` or `file` event (or `failed`) and closes the stream. Paths are project-relative; links, blocked names, binary content, and reads over 128 KiB are rejected. Busy sessions return 409.

### Project and turn records

`Project` has `ownerId` (authenticated GitHub account ID), `id` (UUID, also the AgentCore session ID), `title`, `createdAt`, and `updatedAt` (ISO timestamps). It may have `repository` (`owner/name`) and `preview` (most recent successful revision). The primary key is `(ownerId, id)`.

`Turn` belongs to `(ownerId, projectId)` with an `id` (UUID), `prompt`, `startedAt`, `status` (`running`, `published`, `failed`), optional `finishedAt` and `error`, and optional `preview`. Its durable transcript is an ordered log of bounded events, not an in-memory browser stream. Use `(ownerId#projectId, turnId)` to address a run; log events use a monotonically increasing index. An interrupted run must not take the previous successful preview away.

`Preview` is `{ url, revisionId, gitSha, buildMs }`. Store GitHub commit links separately if the publisher cannot preserve the sandbox commit SHA. Preview frames must not share the Doable application origin. Owner identity is resolved server-side and must never come from client JSON.

### Ownership

- `apps/platform/app/features/turns/`: streaming route handling and transcript adapter; `/api/turn` is operator-only until the authenticated path is ready.
- `apps/platform/app/features/projects/`: DynamoDB storage and domain schemas; `infra/data/` provisions its tables.
- `apps/platform/app/features/auth/`, `apps/platform/app/features/github/`: OAuth and GitHub publication; `/api/auth/$` serves Better Auth.
- `runtime/`: AgentCore server, image, and runtime provisioning. `infra/web/`: Lambda hosting. One owner edits shared dependency and deploy files.
