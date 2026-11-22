# Doable agent-chat contract

## Identity and project records

Better Auth serves GitHub OAuth and session endpoints under `/api/auth/$`. The
web resolves `ownerId` from the authenticated GitHub account, never from client
input. Project access requires a session, the local operator allowlist, and a
project belonging to that owner. GitHub OAuth requests `public_repo`.

### Reviewer accounts

While reviewer mode is on, five hackathon reviewer logins also sign in, with
email and password (Better Auth `emailAndPassword`, `disableSignUp`):
`reviewer1@doable.farmaan.dev` to `reviewer5@doable.farmaan.dev`, all with the
password in `DOABLE_REVIEWER_PASSWORD` (published for reviewers, so public).
Reviewer mode is on only with `DOABLE_REVIEWERS=on`, a password of 12 to 128
characters and `DOABLE_REVIEWERS_UNTIL` (an ISO date, meaning through that UTC
day, or an ISO date-time) still in the future; anything else is off. While off,
`POST /api/auth/sign-in/email` answers 404, the sign-in page has no reviewer
form (public `readReviewerSignIn()` answers `{ open }`), and an existing
reviewer session reads as signed out on every request. Sign-up, password change
and reset routes are never served. Better Auth has no database here: its users
live in each web process's memory, so the accounts are seeded idempotently
(created, or their hash replaced when the password changed) before that
process's first reviewer sign-in, and sessions stay the encrypted eight-hour
cookie. A seeded user carries a server-only `reviewer` field (never set from
input); a user with a `githubId` is never a reviewer.

Each reviewer is its own owner, `reviewer-<n>`, which no GitHub ID can equal, so
projects, races, uploads, warm reservations, connection rows, read-aloud
allowances and preview claims are scoped to that reviewer as they are to the
owner (every project read, relay and claim checks `(ownerId, id)` first).
`readWorkspaceSession` returns `reviewer: { until } | null`. Reviewers differ
from the owner only here, all enforced by the web:

- Reviewer sandboxes always use the separate reviewer Claude token, including Codex sandboxes:
  Fargate injects `DOABLE_REVIEWER_CLAUDE_SECRET_ARN` (`doable/claude-reviewer`), and local Docker
  mounts `DOABLE_LOCAL_REVIEWER_TOKEN_FILE` (default `.amp/in/claude-token-reviewer`, mode 600).
  Missing configuration, an owner source, or a pre-existing sandbox with a different source
  refuses access with "Reviewer Claude access isn't configured". Such a legacy sandbox must
  be stopped and replaced before use; changing a secret never changes a running container.
  Owner sandboxes are unchanged. Reviewers never receive a pasted owner token via `/claude-auth`
  or `/messages`; null selects their sandbox's reviewer token. `GET /api/claude` answers
  `{ status: "not-connected", provided: true }` and every `POST` 403.
- Reviewer Codex and races are unavailable. The owner's access token must not enter a
  reviewer sandbox, including on reconnect or rejection. `GET /api/codex` answers
  `{ connected: false, provided: true }` and every `POST` is 403 for reviewers.
- No GitHub token is ever sent to a reviewer's sandbox (`POST /github` is
  skipped), repositories are never verified for them, and Ship is disabled.
- One running app at a time, both sides of a race counting as one: before a
  reviewer's sandbox starts (chat probe, stream or action, workbench read,
  creating an app or race), every other running app of theirs is asked to
  sleep with `POST /retire`; if one refuses (a turn, a queued prompt or a
  request) the start is refused. The relay answers 429 with
  `x-doable-reviewer-limit: apps` and a sentence; `createWorkspaceProject` and
  `createWorkspaceRace` answer `{ error }`. Admissions are serialized per
  reviewer. Warm starts are skipped for reviewers. Locally a reviewer's sidebar
  status reads never start a container.
- At most 10 new apps per login per UTC day (`usage:apps:<YYYY-MM-DD>`), reserved before creation. Reopening an app does not spend a creation. Reviewer logins cannot upload files or use the owner's OpenRouter speech or transcription key.
- While judging, Fargate allows 10 threads. Each reviewer has a single DynamoDB `reviewer:slot` launch reservation across web processes; an uncertain launch holds the slot for operator reconciliation. A reviewer cannot evict owner tasks to make space. Outside the window the cap is five. The web stops reviewer-marked tasks or local containers when the window closes and retries every minute. Revoke the dedicated provider credential separately.
- 30 sends per UTC day across their apps (an edit replaces the queued prompt and
  is not counted): a conditional `ADD` on a `usage:turns:<YYYY-MM-DD>` row under
  their `ownerId` (never listed as a project), given back for an explicit invalid
  message (400) or occupied queue (409). A lost response or internal failure
  may follow acceptance and stays counted. Over the limit a send answers 429 with
  `x-doable-reviewer-limit: turns` and "Reviewer limit reached for today. Your
  30 messages reset at midnight UTC." before the sandbox is touched.
  `readReviewerAllowance()` returns `{ left, perDay }` (null for the owner).

A DynamoDB table (`doable-projects` in production, DynamoDB Local in local
dev) stores projects keyed by `(ownerId, id)`: `ownerId`, project UUID
`id`, `title`, `createdAt` and `updatedAt` (ISO timestamps), and `localChat: true`
for newly created threads. Reads also admit the original local proof project by
its configured UUID, even without the marker. Other records are left in place
and are not shown in chat. Repository links, transcripts and preview URLs are
not stored in the project record. `lastStatus` keeps the last runtime status
the web read (new threads start `not-started`). The sidebar and the thread tab
both show the running sandbox's status; while it is stopped they show
`lastStatus`, with a saved `working` shown as `failed` (the runtime records
that turn as failed when it next starts) and rows without it shown as `ready`.
On Fargate the sidebar list reads every running sandbox from one ECS
`ListTasks` (and one `DescribeTasks`), however many apps are stopped; when
that listing fails, the poll shows each saved status without looking projects
up one by one.
The same table holds one encrypted `connection:codex` row per owner for the
Codex credential and one `connection:claude` row for the owner's Claude setup
token; neither is a project. Both are AES-256-GCM under a key derived per owner
and per connection from `BETTER_AUTH_SECRET`; an empty value is a removed
connection.

Thread creation fixes `agent` to `claude` or `codex`. Rows without an agent use
Claude. The chat relay trusts the persisted value, never an agent supplied in a
chat action. On the new-app page the model picker lists both agents' models and
the app is created with the agent of the chosen model (Claude by default);
creating a `codex` thread requires a ChatGPT connection. An existing thread's
picker lists only its own agent.

A race ("Claude and Codex, side by side", trigger label "Both") is two normal
projects created together by `createWorkspaceRace({ title, warmId? })`, in one
DynamoDB transaction: both carry the same `raceId` (UUID) and `raceSide`
(`claude` | `codex`, equal to their `agent`). It answers `{ error }` without
ChatGPT connected, as a Codex thread does; a valid `warmId` becomes Claude's
project id and Codex starts cold. The browser then delivers the same submission
(text and attachments) to each project through the normal first-message path,
Claude's with the chosen Claude model and Codex's with the chosen Codex model.
`readWorkspaceRace({ raceId })` returns `{ id, title, claude, codex }` (project
ids) only while both listed sides are this owner's, else null.
`settleWorkspaceRace({ raceId, keep })` takes a side's project id or `both`: the
kept projects lose `raceId` and `raceSide` (and take a new `updatedAt`); the
other gets `archived: true` and its sandbox is asked to exit through private
`POST /retire`, best effort (a running turn, queued prompt or request refuses,
and it idles out instead). Each update is conditional on the race, so a second
settle answers `{ error }`. Lists never return archived projects, and
`readWorkspaceProject` returns null for one without looking up its sandbox. The
chat relay and the workbench relay never start an archived project's sandbox:
a chat `POST` answers 409 with the plain sentence "This app was archived." (as
the relay's other refusals do), and the readiness probe, the event stream and
workbench reads answer 410 with it. Project
summaries and views carry `race: { id, side }` while the race is active, and
lists show an active race as one row linking to `/race/$raceId`. Every race
function resolves the owner from the session, as the other project functions do.

Same-origin `POST /api/projects/warm` (session and allowlist checks as
for chat) reserves one warm project id per owner for five minutes, starts its
sandbox and returns `{ warmId }`; repeating it returns the live reservation.
`createWorkspaceProject` accepts an optional `warmId` and uses it as the new
project id only when this owner reserved it and it has not expired. Warm
reservations are in web memory; an unclaimed sandbox exits on its own.

## Sandbox lifecycle and trust boundary

Every thread has one sandbox from the chat image (`runtime/Dockerfile.chat`),
which runs `runtime/chat.mjs`. It owns the Claude Code or Codex app-server
process, the append-only event log and the workspace. Concurrent lookups for one project share startup.
Closing a tab or restarting the web server does not stop Claude. Stopping the
sandbox preserves files and the log; an interrupted turn is not replayed, and
the runtime restarts the saved preview on its next boot.

Locally (`DOABLE_SANDBOX_DRIVER` unset or `docker`) the sandbox is one Docker
container with its own workspace volume, runtime bearer and preview port. New
threads also get their own Docker network. The launcher replaces outdated
containers without deleting their volumes.

In production (`DOABLE_SANDBOX_DRIVER=fargate`) each thread is one ECS task with
its own EFS access point. RunTask marks thread tasks `startedBy: doable-thread`;
at most five run at once outside judging (ten during judging), and the web task never counts. An owner start that finds the
cap full makes room inside the web's admission chain (one start at a time): it
reads private `GET /status` from every running thread task and frees a slot in
this order, waiting up to 45 s each time until ECS no longer reports the task
running before RunTask:

1. A task ECS reports running whose runtime is dead is stopped with ECS
   `StopTask` (reason "Doable: unreachable sandbox"): `/status` failed and
   `/ping` (no Git, two tries) failed too, in reads at least two minutes apart
   with no failure gap over three minutes and no answer in between (a status
   read for the sidebar counts as an answer). A runtime that answers `/ping`
   is alive and never a candidate.
2. An idle sandbox is asked to exit with private `POST /retire`: never one with
   an active turn, a queued prompt, chat use in the last 30 seconds, or an
   opening message on its way (a project this web created or claimed from a
   warm id in the last five minutes whose first send has not reached the
   runtime). It prefers an empty journal (an unclaimed warm start), then a
   sandbox no page is streaming, then within each of those a sandbox whose
   preview was not leased in the last two minutes (`previewIdleMs`), then the
   one idle the longest. An open preview is not chat use, so a background tab's
   iframe never holds a slot.
3. A runtime whose `/status` this web cannot parse (an older release) is asked
   to retire. It is stopped with ECS ("Doable: old runtime") only when
   `/retire` answers 404 or 405 (the runtime predates it) and its status body
   does not say `working`; a timeout or any other answer leaves it running.
4. Only then, a turn that looks hung is stopped with ECS ("Doable: hung
   sandbox"): `active` with no journal record and no chat use for 20 minutes
   (`journalIdleMs` and `idleMs`), the longest silent first. A sandbox with
   recent activity is never stopped.

When nothing frees a slot the start fails as busy (see the readiness probe). A
speculative warm start never retires anything: at the cap it is skipped
silently. ECS stops only tasks marked `startedBy: doable-thread`; the next boot
records an interrupted turn as failed. The runtime exits promptly on SIGTERM
after finishing the journal appends in flight. After a release, a start that
finds the project's own task on another image than the current thread image,
started before this web process booted (so during a rolling web deploy the old
web never rolls a sandbox the new one started), rolls it when it could be
retired now by the rules above: `POST /retire`, falling back to `StopTask` as
in step 3, then, once ECS reports the old container stopped (up to 40 s), a
fresh task on the current image. Both image strings are logged. A busy one
keeps serving and rolls at its next idle start. The runtime bearer
is an HMAC of the project id with `DOABLE_SANDBOX_SECRET`, sent in the RunTask
override. Thread tasks accept ports 8080 and 5173 only from the web security
group. The runtime exits
after `DOABLE_IDLE_MS` without use, which the web sets from
`DOABLE_THREAD_IDLE_MS` (default one hour); a sandbox with an empty journal
exits after at most ten minutes. Every authorized request except `GET /status`,
`POST /retire` and `POST /preview-lease` counts as chat use; a preview lease
also delays the idle exit, and an active turn, a queued prompt or an open event
stream keeps it awake. The web reuses a resolved sandbox endpoint for
ten seconds and forgets it when a relay to it fails. The preview gateway
exchanges the ten-minute signed claim link for a `__Host-` cookie scoped to the
thread's preview host (`__Host-doable-preview`, Secure, HttpOnly, Lax); it lasts
an hour and is re-signed on any request with less than five minutes left. Claim
links and cookies are HMACs over different scopes (`preview-claim:` and
`preview-cookie:`), so neither is accepted as the other. The gateway serves only
requests carrying the `x-doable-origin` key CloudFront adds (compared in
constant time, as the runtime compares its bearers), strips upstream
`Set-Cookie`, and posts the runtime's `/preview-lease` every 20 seconds while a
preview response or HMR socket is open. A connection reset on either side ends
only that request or socket; the gateway shares its process with the web
server. Server functions use TanStack Start's CSRF
middleware (Sec-Fetch-Site same-origin, else the app's Origin).

Locally, runtime and preview ports bind to loopback on the host. Doable uses
`127.0.0.1` for the web app and `localhost` for preview so preview requests do
not receive app cookies. Except for `/ping` and `/mcp` (its own token), runtime
endpoints require the server-only bearer. Do not expose the runtime or give
another user access: full-access tools can read the Claude subscription
credential (mounted locally, a task secret on Fargate), the owner's own Claude
token in the Claude process's environment, the owner's ChatGPT access token
held by the runtime, and any GitHub token provided to their sandbox. Move credentials outside tool execution before
adding anyone else. A reviewer's agent can read the dedicated reviewer Claude token.
The web counter does not limit use of that token outside Doable. Keep reviewer mode
off except during a review window and revoke the dedicated token afterward.

## Chat and status

- Web `GET /api/projects/$projectId/chat?after=N` relays runtime `GET /events`.
  It replays records after index `N` as SSE, signals `ready`, then streams live
  records. Each record is `{ index, at, kind, data }` with kind `message`,
  `frame`, `queue`, `exposed-app` (`{ port: 5173, title }`, rendered as an
  Open Preview card on its turn), `preview-error`, `preview-error-cleared`, or
  `end`. Reconnecting never resends a prompt.
- `preview-error` (`{ summary, tail }`) is a dev-server error the runtime read
  in the preview log (`runtime/preview-errors.mjs`): a line with Vite's
  `Internal server error`, `Failed to resolve import`, `Pre-transform error` or
  `[plugin:`, a `SyntaxError`, `ReferenceError` or `TypeError`, `Error:` or
  `npm error` at line start, or the runtime-owned dev server exiting non-zero.
  A burst of lines settles after 1.5 s of quiet into one record. `summary` is
  the first error's message without Vite's timestamp and label (at most 200
  characters); `tail` is the log's last 60 lines (at most 8 KB), stripped of
  terminal codes and redacted like `/terminal`. It is recorded only while no
  turn runs (an error during a turn is recorded once the turn ends if the app
  has not recovered), never in an empty journal, and not again for the same
  summary until it clears. `preview-error-cleared` (`{ reason: "recovered" |
  "turn" }`) follows when Vite reports the app serving again (an HMR update,
  page reload, dependency re-optimization, restart or `ready in`), the
  runtime's dev server answers after a start, or a turn starts. The current
  error is the latest `preview-error` with no clear after it; it survives a
  sandbox restart until the log shows a recovery.
  Claude frames over 256 KiB are journaled without image bytes and with tool
  output cut to its last 64 KiB; other oversized frames are dropped.
  A queued prompt is sent whenever the agent becomes idle, including after a
  turn fails and after the sandbox restarts. A queued Codex prompt waits for
  ChatGPT access, which the sandbox keeps in memory only: when a Codex thread's
  event stream opens, the relay hands the owner's current access to private
  `POST /codex-auth` (`{ accessToken, chatgptAccountId }`, best effort), and a
  send or edit carries it too. A Codex prompt still held without access ten
  minutes after it was due fails visibly (a `message` record and an `end`
  record with "Could not send the queued message: reconnect Codex in
  Connections."), so it never pins the sandbox. A turn always ends with an `end` record, even
  when app-server exits before the turn starts. A torn final journal line (a
  crash mid-append) is skipped on replay and ended at boot, so the next record
  stays readable.
- Web `HEAD /api/projects/$projectId/chat` is the readiness probe. It starts a
  stopped sandbox and waits up to 1.5 s: 204 once the runtime answers `/ping`,
  else 202 with `x-doable-phase: reserving | loading | starting` (omitted when
  no start is recorded), both `cache-control: no-store`. `reserving` is before
  the task or container exists (Fargate `PROVISIONING`), `loading` is the image
  pull and container start (Fargate `PENDING`/`ACTIVATING`), `starting` is a
  running task whose `/ping` has not answered. The start records its phase from
  the DescribeTasks polls it already makes, so the probe adds no ECS or Docker
  calls. Phases only advance within one start. The browser times each phase
  from the first answer that reported it; a step reads done only after a later
  phase or 204 arrives, and a 202 without the header keeps the single
  "Starting workspace" label. When every sandbox slot holds another app's turn
  (Fargate), the probe, the event stream and chat actions answer 503 with
  `x-doable-sandbox: busy` and, except for HEAD, `{ error: "Every sandbox is
  busy with another app. Try again when one finishes." }`. A start that fails
  this way after the probe answered 202 is reported by every probe for 5 s
  after the first report (so both the page's readiness poll and a waiting first
  message hear it); the probe after that starts again, as does any chat action
  or a probe sent with `x-doable-retry: 1` (the owner's Retry of a first
  message). The browser stops waiting at the first busy
  answer and shows the message on the message's delivery note, with Retry
  (which re-delivers to the same project).
- A thread page that stays hidden for 60 seconds closes its event stream, so a
  background tab never keeps a sandbox awake; showing the page again checks
  readiness (starting the sandbox if it stopped) and resumes from the last
  index. The pause is not shown as a lost connection.
- Web `POST /api/projects/$projectId/chat` requires the app origin and relays
  JSON to runtime `POST /messages`: `{ action: "send" | "edit", prompt }`,
  `{ action: "remove" }`, or `{ action: "stop" }`. One editable prompt can wait
  behind the active turn. Stop requests a native interrupt without rolling back
  files. The web surfaces sandbox failures without recycling another thread.
- `GET /api/models?agent=claude|codex` requires an authorized session but no
  project. The default is Claude. It reads Claude's `initialize` or Codex's
  `model/list` catalog without sending a turn. Send and edit validate optional
  `model` and `effort` against the thread's agent catalog. Omitting both uses
  the agent's defaults. Codex's catalog marks `gpt-5.6-sol` as its only default
  when `model/list` offers it (native order otherwise kept), else keeps Codex's
  own; the chat relay sends a Codex send or edit without a model (race sides,
  new Codex apps, follow-ups) with that default's id and no effort, so the
  model's own default effort applies and Codex never picks its own model. A
  Codex send never waits for discovery: it is checked against the last catalog
  read, even a stale one, which refreshes in the background (at most once a
  minute after a failed discovery). Before any catalog has been read, a send
  without a model runs `gpt-5.6-sol` and an explicit pick goes through
  unchecked (app-server refuses an unknown model). A `gpt-5.6-sol` the catalog
  no longer offers runs the catalog's default, keeping its effort when that
  model offers it. When a Claude catalog cannot be read the send answers 503
  `{ error }` without touching the sandbox. Changes apply between turns; each harness resumes its
  own saved conversation. Message
  records retain the selection; queue records keep their prompt as `data` and
  store the queued selection separately as `choice`.
- `GET /api/codex` returns `{ connected }` for the allowlisted owner. When
  ChatGPT refuses the stored refresh token (400 or 401 from its token
  endpoint) and the stored credential still holds the refused refresh token
  (another web process may have rotated it), the web clears it, so the account reads as not
  connected, and the chat send answers 409 "Your ChatGPT sign-in expired.
  Reconnect Codex in Connections." without touching the sandbox; another
  refresh failure answers 503 `{ error }` and keeps the credential. Same-origin
  JSON `POST` accepts `{ action: "start" | "poll" }` for ChatGPT device sign-in
  and `{ action: "disconnect" }`, which clears the stored credential (Codex sends
  then answer 409 until the owner connects again; a running turn keeps its
  in-memory token). The browser receives the user code and verification link,
  never a token or provider device ID. Only the web server stores and refreshes
  the encrypted owner-scoped credential. For Codex turns, the private relay
  supplies an access token to native app-server external auth in memory only,
  refreshing it first when it has under 60 minutes left. When app-server asks to
  refresh a rejected token (`account/chatgptAuthTokens/refresh`), the runtime
  answers with a newer access token the web has supplied since, or an error;
  the sandbox never holds a refresh token. The journal contains translated
  display frames, never account RPC frames.
- Codex app-server events are journaled as the Claude frames the web already
  reads (`runtime/codex.mjs`, recorded Codex 0.155.1 and
  0.162.1 frames and app-server 0.169.0's schema). A `commandExecution` is a
  `Bash` call whose command is the script inside one outer `sh|bash|zsh -c`/`-lc`
  wrapper whose argument is one shell word (Codex writes a quote as `'"'"'`),
  unquoted; anything else, or an empty script, stays verbatim. Each `fileChange` change is
  a `Write` (add) or `Edit` call whose result carries `tool_use_result:
  { codexChange: { kind, diff } }`, `kind` being `add`, `update`, `delete` or
  `rename` (an update with a `move_path`) and an add's diff the new content.
  Every `turn/plan/updated` is a `TodoWrite` holding the whole plan. A
  `webSearch` is `WebSearch { query }` (or `WebFetch { url }` for an opened
  page), `imageView` is `view_image { path }`, `imageGeneration` is
  `image_generation { path }` (never its bytes) and `contextCompaction` is
  `context_compaction`; reasoning summaries are not journaled. Threads start
  and resume with `features.default_mode_request_user_input`; an
  `item/tool/requestUserInput` request is journaled as an `AskUserQuestion`
  call and answered at once, telling Codex the owner replies in the next
  message, so the turn ends and the question card's answer is that message.
  A failed turn's result carries its `turn.error` (or the last `error`
  notification Codex will not retry): `errors` is its message and details,
  `codex_error_info` its category, and `api_error_status` 401 for
  `unauthorized`. A `usageLimitExceeded` failure journals Claude's rejected
  `rate_limit_event` for the windows `account/rateLimits/updated` reported
  spent (`rateLimits`, or `rateLimitsByLimitId` beside it), else the fullest
  one, with that `resetsAt`, and a 429 result, so `GET /status` reports
  `limited` and `limit.until` as for Claude; with no window known the turn
  ends with `{ failed: true, error }` (Codex's sentence, with Retry). A full
  window on a turn that did not fail never limits the thread. An emptied plan
  is not journaled; a Claude task list whose tasks are all deleted clears the
  checklist. Plan and question items are never a race lane's current step.
  app-server refusing `turn/start` (an unknown model) ends the turn
  with its message. A saved thread whose resume fails with "no rollout found
  for thread id" starts a new thread, which replaces the saved one.
- When ChatGPT refuses the sign-in during a Codex turn (the turn fails as
  `unauthorized`, or fails without a category after the runtime had no newer
  token for a refresh), the
  turn ends with `{ failed: true, error: "ChatGPT refused the sign-in.
  Reconnect Codex in Connections." }`, the runtime drops that token from
  memory (a queued Codex prompt waits for new access) and reports
  `codexRejected: { fingerprint, at }` in `GET /status`. When the web reads a
  fingerprint matching the stored access token it marks that credential
  expired and hands the refreshed access to that sandbox's `/codex-auth` (as
  when its event stream opens), so a prompt queued behind the turn is sent; a
  refused refresh instead clears the credential, and sends answer 409 "Your
  ChatGPT sign-in expired. Reconnect Codex in Connections." as above.
- `GET /api/claude` returns `{ status: "connected" | "rejected" |
  "not-connected" }` for the allowlisted owner. Same-origin JSON `POST` accepts
  `{ action: "connect", token }` and `{ action: "remove" }` and answers the new
  `{ status }`. Connect checks only that the token has the shape of a
  Claude subscription setup token (`sk-ant-oat01-` and at least 27 more of `[A-Za-z0-9_-]`,
  at most 4096 characters, surrounding whitespace trimmed); anything else
  answers 400 `{ error: "That isn't a Claude setup token. Run claude setup-token
  and paste what it prints." }` and stores nothing. The token is stored
  encrypted (above) and never returned, logged or sent to the browser; saving
  it again clears a rejection. Remove clears it.
- A Claude turn uses the owner's token when Claude Code is connected, else the
  server token the sandbox started with (so apps keep working without a
  connection). The sandbox keeps the owner's token in memory only. The relay
  tells it which to use with private `POST /claude-auth`: `{ token, since }`
  (the owner's token and when it was saved), `{ token: null }` (not connected:
  the server token) or `{ rejected: true }` (the stored token was refused). It
  posts this when a Claude thread's event stream opens and, after a Connect or
  Remove in Connections, to each of the owner's running Claude sandboxes it can
  find without starting one (every running one on Fargate, from one ECS
  listing; locally the ones it used in the last ten seconds). Both are best
  effort with the same retries as `/codex-auth` (0, 2, 8 and 30 s). A send or
  edit carries `claude: { token, since } | null` to `/messages`. A malformed
  value answers 400. The runtime applies the token as `CLAUDE_CODE_OAUTH_TOKEN`
  of the next Claude process (it restarts Claude between turns when the token
  changes); a running turn keeps the token it started with, also after Remove.
  The token is redacted from the journal, `/terminal` and preview-error tails
  like the server token.
- Claude prompts wait in the queue (visibly, as a queued prompt) while the
  runtime may not send them. A prompt restored at boot waits until the web
  first says which token to use; if nothing does within ten minutes it goes on
  the server token. While the owner's token is refused every Claude prompt
  waits, and one still held ten minutes after it was due fails visibly, as a
  held Codex prompt does, with "Could not send the queued message: reconnect
  Claude Code in Connections." A direct send that carries no `claude` field (an
  older web) runs at once on the current token. Any `/claude-auth` or send that
  releases the hold sends the queued prompt first; that send then queues
  behind it instead of answering 409.
- When Claude Code refuses the owner's token during a turn (a frame with
  `error: "authentication_failed"`, or a result with `api_error_status: 401`),
  the runtime stops that Claude process at once instead of letting it retry,
  ends the turn with `{ failed: true, error: "Claude refused your token.
  Reconnect Claude Code in Connections." }`, never retries it on the server
  token, holds any prompt queued behind it, and reports `claudeRejected: {
  fingerprint, at }` (the token's SHA-256 hex and when) in `GET /status`. The
  same token supplied again keeps the hold unless its `since` is after the
  refusal (pasted again); another token or `{ token: null }` (Remove) releases
  it. When the web reads a status (the thread re-reads it after every turn)
  whose fingerprint matches the stored token and whose time is not before it
  was saved, it marks the connection `rejected`. A Claude send or edit then
  answers 409 with that sentence without touching the sandbox, and sandboxes
  are told `{ rejected: true }`, until the owner pastes a token again or
  removes the connection.
- `POST /api/composer/uploads` accepts same-origin raw file bytes before a
  project exists. Send `content-type`, URI-encoded `x-doable-file-name` and
  `x-doable-file-size`. The web stores uploads under an authenticated owner’s
  directory and returns an attachment reference. Limits are 50 MiB per file
  and 10 MiB per image; references expire after 24 hours.
- `GET /api/composer/uploads/$uploadId` returns the bytes of the signed-in,
  allowlisted owner's own upload (another owner's ID is 404, an expired one 410,
  a cross-site fetch 403). It sends the stored `content-type`, `content-length`,
  `cache-control: private, no-store`, `x-content-type-options: nosniff` and a
  sandboxed `content-security-policy`. PNG, JPEG, GIF and WebP images are
  `content-disposition: inline` so sent messages can preview them; every other
  file is `attachment` with an RFC 5987 UTF-8 name.
- Chat send and edit accept optional `attachments` references. The web checks
  ownership, metadata and expiry before staging bytes through private
  `PUT /attachments/$item/$filename`. Files land in the thread volume under
  `/mnt/workspace/chat/attachments`, outside the Git checkout and preview root.
  Claude receives a path list; message records keep the draft text and
  attachment references, not the file bytes.
- `GET /api/composer/transcription` reports `{ configured }` for the authorized
  operator. Same-origin `POST` accepts TanStack AI transcription input and
  `x-doable-audio-duration-ms`, verifies WebM or MP4 audio (10 MiB and 120 seconds
  maximum), and streams the transcription as SSE. The language is pinned to English
  (`language: "en"`), not auto-detected. Without `OPENROUTER_API_KEY`
  (`.amp/in/local.env` locally, the `doable/web` secret in production), POST
  returns 503. Dictation does not send a chat turn.
- Same-origin `POST /api/voice/speech` takes `{ text }` (strict, 1 to 1,000
  characters after trimming, 8 KiB body) from an allowlisted session and returns
  the sentence as `audio/mpeg` (`no-store`, `nosniff`) for voice mode's
  read-aloud. It uses the same `OPENROUTER_API_KEY` (503 `{ configured: false }`
  without it, and the browser's own `en-US` voice reads instead; other 503s are
  retried per sentence). Models are tried in order, each with its own voice, until one
  answers with audio: `elevenlabs/eleven-flash-v2.5` (`sarah`), `elevenlabs/eleven-turbo-v2.5`
  (`sarah`), `microsoft/mai-voice-2.1` (`en-US-Harper:MAI-Voice-2.1`),
  `mistralai/voxtral-mini-tts-2603` (`en_paul_neutral`); a model that fails is tried last for
  10 minutes, and only its model id and status are logged. The client cannot choose the model or voice. 120
  requests per owner per minute and 200,000 characters per owner per UTC day,
  in process memory (429, the daily one with `{ limit: "daily" }`), 6 seconds for
  each model to start answering within a 30-second cap per request (a refused or
  unfunded key, 401/402, stops at once), and provider errors return only 502; the text and key are never logged or echoed.
- Before each send, when a GitHub token is available, the web sends `{ token }`
  to private `POST /github`. The runtime retains it in memory for Claude's
  GitHub tooling and does not return it to the browser or log it in the transcript.
  Creating a public repository, committing, and pushing are agent tool calls,
  not automatic web or runtime side effects.
- Private `GET /status` returns `{ status, limit, repository, head, active,
  queued, empty, idleMs, viewers, journalIdleMs, previewIdleMs, claudeRejected,
  codexRejected }` (`claudeRejected` and `codexRejected` are null or the last
  refused owner token, above). Of the
  others, the last seven are for
  admission: `active` (a turn is running), `queued` (a prompt waits), `empty`
  (the journal has no records), `idleMs` (since the last chat use), `viewers`
  (open event streams), `journalIdleMs` (since the last journal record or
  boot) and `previewIdleMs` (since the last preview lease, or null). The web
  accepts runtimes without the last two and never treats their turns as hung. Private POST bodies are at most 64 KiB, counted as
  they stream when there is no `content-length`. Private `POST /retire` answers 409 `{ blocker: "turn" | "queue" |
  "request" }` while a turn runs, a prompt is queued or an upload is in flight;
  otherwise 202, after which the runtime answers every request 503 and exits. Status is
  `not-started`, `working`, `ready`, `stopped`, `failed`, or `limited`. `limit`
  is null or `{ until, resumeAtReset: false }` and expires without resubmitting
  a turn. `repository` and `head` are nullable Git candidates. The web shows a
  repository link only after checking that the repository is public, belongs to
  the signed-in GitHub owner, and its default-branch tip matches sandbox HEAD.

## Workbench relay

Web `GET /api/projects/$projectId/workbench?view=…` applies the same session and
project checks as chat before resolving the sandbox. The private runtime and
`runtime/workbench.mjs` provide these reads:

| View                     | Runtime request          | Result                                                                                                                             |
| ------------------------ | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `files`                  | `GET /files?tree`        | Bounded project tree                                                                                                               |
| `file` (requires `path`) | `GET /files?read&path=…` | Bounded project-relative text read                                                                                                 |
| `changes`                | `GET /changes`           | Current working tree changes relative to HEAD                                                                                      |
| `preview`                | `GET /preview`           | Runtime liveness for the agent-managed server on port 5173; the web returns the preview URL (signed claim link on Fargate) or null |
| `terminal`               | `GET /terminal`          | Bounded, redacted tail of the preview log                                                                                          |

Claude and Codex start the preview through the runtime's MCP tool `expose_app`
(`POST /mcp`, JSON-RPC, `{ port: 5173, name, command }`), which starts or reuses
the command on port 5173, writes its output to the preview log, saves it as
`exposed-app.json` and journals an `exposed-app` record during an active turn.
`/mcp` accepts only a random per-boot MCP token, passed to Claude in its MCP
config and to Codex app-server in `DOABLE_MCP_TOKEN` (named by
`mcp_servers.doable.bearer_token_env_var`, never in its argv, and excluded from
its shell tools' environment); it never accepts the runtime bearer, and the
bearer is never in either agent's argv or environment. Codex approves the
server's tools up front (`default_tools_approval_mode = "approve"`), and its
`mcpToolCall` items are journaled as the same `tool_use`/`tool_result` frames as
Claude's `mcp__doable__expose_app` call. On boot the runtime restarts the saved command,
or `npm run dev` when the app has a dev script and the journal or preview log
shows the preview was used, after `npm install` when the lockfile no longer
matches the image's starter (agent installs land in the previous container's
image layer through the `node_modules` symlink). When the tool is unavailable
the agent starts the dev server itself (Codex detached with `setsid`, so it
outlives the turn); that server is not restarted after the sandbox sleeps.
Codex's command tools end with its turn (app-server runs per turn), so both
agents are told to start any other long-lived process (a database, a worker, a
watcher) detached with `setsid`, its output in a log under the chat root;
such a process stops when the sandbox sleeps.
Preview health is independent of thread status. No builds or revisions are
published automatically. While a `preview-error` is current the stage shows a
notice above the preview whose Fix it sends a normal chat `send` with the
thread's current model and effort: "Fix this error from the dev server:", the
summary and the tail in a fenced code block.

## Ownership

- **Web, storage and runtime:** `apps/platform/app/features/{auth,github,projects}/`,
  every `apps/platform/app/routes/api.*` route, `packages/`, `runtime/` and `infra/`.
  Owns session, project persistence, sandbox lookup and startup, chat, model,
  connection, upload, dictation and speech endpoints, the agent processes, workbench reads, GitHub
  verification, the preview gateway, and local and production releases.
- **Transcript and thread UI:** `apps/platform/app/components/`, `styles.css`,
  `DESIGN.md`, `__root.tsx` and `apps/platform/app/features/workspace/` except
  the workbench. Owns event interpretation, the composer, queue controls,
  sidebar and thread state rendering.
- **Workbench UI:** `apps/platform/app/features/workspace/components/workbench.tsx`
  and the file tree preset. Owns the Preview, Files, Changes and Terminal dock.
