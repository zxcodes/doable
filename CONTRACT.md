# Doable agent-chat contract

## Identity and project records

Better Auth serves GitHub OAuth and session endpoints under `/api/auth/$`. The
web resolves `ownerId` from the authenticated GitHub account, never from client
input. Project access requires a session, the local operator allowlist, and a
project belonging to that owner. GitHub OAuth requests `public_repo`.

DynamoDB Local stores projects keyed by `(ownerId, id)`: `ownerId`, project UUID
`id`, `title`, `createdAt` and `updatedAt` (ISO timestamps), and `localChat: true`
for newly created threads. Reads also admit the original local proof project by
its configured UUID, even without the marker. Other records are left in place
and are not shown in chat. Thread status, repository links, transcripts and
preview URLs are not stored in the project record.

## Sandbox lifecycle and trust boundary

Each thread has one Docker sandbox with its own workspace volume, runtime
bearer and preview port. New threads also get their own Docker network. Concurrent
lookups for one project share startup. The chat image (`runtime/Dockerfile.chat`)
runs `runtime/chat.mjs`, which owns the Claude Code process and the append-only
event log and workspace on the volume. Closing a tab or restarting the web
server does not stop Claude. Stopping the container preserves files and the log;
an interrupted turn is not replayed, and a live preview may need to be restarted.
The launcher replaces outdated containers without deleting their volumes.

Runtime and preview ports bind to loopback on the host. Doable uses `127.0.0.1`
for the web app and `localhost` for preview so preview requests do not receive
app cookies. Except for `/ping`, runtime endpoints require the server-only
bearer. Do not expose the runtime or give another user access: full-access
tools can read the mounted Claude subscription credential and any GitHub token
provided to their sandbox. Move credentials outside tool execution before
adding anyone else.

## Chat and status

- Web `GET /api/projects/$projectId/chat?after=N` relays runtime `GET /events`.
  It replays records after index `N` as SSE, signals `ready`, then streams live
  records. Each record is `{ index, at, kind, data }` with kind `message`,
  `frame`, `queue`, or `end`. Reconnecting never resends a prompt.
- Web `POST /api/projects/$projectId/chat` requires the app origin and relays
  JSON to runtime `POST /messages`: `{ action: "send" | "edit", prompt }`,
  `{ action: "remove" }`, or `{ action: "stop" }`. One editable prompt can wait
  behind the active turn. Stop requests a native interrupt without rolling back
  files. The web surfaces sandbox failures without recycling another thread.
- `GET /api/models` requires an authorized session but no project. It reads
  the pinned Claude Code binary's `initialize` catalog without sending a turn.
  Send and edit accept optional `model` and `effort`, validated against that
  catalog. Omitting both uses Claude's defaults. Changes apply between turns;
  the runtime resumes the saved conversation when it restarts Claude. Message
  records retain the selection; queue records keep their prompt as `data` and
  store the queued selection separately as `choice`.
- `POST /api/composer/uploads` accepts same-origin raw file bytes before a
  project exists. Send `content-type`, URI-encoded `x-doable-file-name` and
  `x-doable-file-size`. The web stores uploads under an authenticated owner’s
  directory and returns an attachment reference. Limits are 50 MiB per file
  and 10 MiB per image; references expire after 24 hours.
- Chat send and edit accept optional `attachments` references. The web checks
  ownership, metadata and expiry before staging bytes through private
  `PUT /attachments/$item/$filename`. Files land in the thread volume under
  `/mnt/workspace/chat/attachments`, outside the Git checkout and preview root.
  Claude receives a path list; message records keep the draft text and
  attachment references, not the file bytes.
- `GET /api/composer/transcription` reports `{ configured }` for the authorized
  operator. Same-origin `POST` accepts TanStack AI transcription input and
  `x-doable-audio-duration-ms`, verifies WebM or MP4 audio (10 MiB and 120 seconds
  maximum), and streams the transcription as SSE. Without `OPENROUTER_API_KEY`
  in `.amp/in/local.env`, POST returns 503. Dictation does not send a chat turn.
- Before each send, when a GitHub token is available, the web sends `{ token }`
  to private `POST /github`. The runtime retains it in memory for Claude's
  GitHub tooling and does not return it to the browser or log it in the transcript.
  Creating a public repository, committing, and pushing are agent tool calls,
  not automatic web or runtime side effects.
- Private `GET /status` returns `{ status, limit, repository, head }`. Status is
  `not-started`, `working`, `ready`, `stopped`, `failed`, or `limited`. `limit`
  is null or `{ until, resumeAtReset: false }` and expires without resubmitting
  a turn. `repository` and `head` are nullable Git candidates. The web shows a
  repository link only after checking that the repository is public, belongs to
  the signed-in GitHub owner, and its default-branch tip matches sandbox HEAD.

## Workbench relay

Web `GET /api/projects/$projectId/workbench?view=…` applies the same session and
project checks as chat before resolving the sandbox. The private runtime and
`runtime/workbench.mjs` provide these reads:

| View                     | Runtime request          | Result                                                                                                     |
| ------------------------ | ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `files`                  | `GET /files?tree`        | Bounded project tree                                                                                       |
| `file` (requires `path`) | `GET /files?read&path=…` | Bounded project-relative text read                                                                         |
| `changes`                | `GET /changes`           | Current working tree changes relative to HEAD                                                              |
| `preview`                | `GET /preview`           | Runtime liveness for the agent-managed server on port 5173; the web returns the mapped preview URL or null |
| `terminal`               | `GET /terminal`          | Bounded, redacted tail of the preview log                                                                  |

The agent starts the preview with its command tools when the request needs it.
Preview health is independent of thread status. No builds or revisions are
published automatically.

## Ownership

- **Web and storage:** `apps/platform/app/features/{auth,github,projects}/`,
  `routes/api.auth.$.ts`, `routes/api.projects.$projectId.chat.ts`, and
  `infra/local/`. Owns session, project persistence, sandbox lookup and startup,
  chat authorization and relay, and GitHub verification.
- **Transcript and thread UI:** `apps/platform/app/features/workspace/` chat
  client and transcript, composer and workspace shell/view, plus
  `apps/platform/app/components/app-sidebar.tsx` and thread status presentation.
  Owns event interpretation, queue controls and thread state rendering.
- **Runtime and workbench:** `runtime/chat.mjs`, `runtime/workbench.mjs`,
  `runtime/Dockerfile.chat`, `apps/platform/app/routes/api.projects.$projectId.workbench.ts`,
  and `apps/platform/app/features/workspace/{workbench.queries.ts,components/workbench.tsx}`.
  Owns the Claude process, workspace events, runtime endpoints and workbench reads and UI.
