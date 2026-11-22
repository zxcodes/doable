# Doable architecture

How Doable fits together today. `CONTRACT.md` is the wire contract between the web app, the
sandbox runtime and storage. `AGENTS.md` holds the rules, and `DESIGN.md` owns the UI. Update this
file when a change moves a boundary, a credential or a data owner.

Doable is a single-owner app builder: one owner chats with Claude Code or Codex about a React/Vite app, and each
thread gets its own sandbox, preview and workbench. The same web app and runtime run in two
places, chosen by `DOABLE_SANDBOX_DRIVER`:

- **Production** (`fargate`): AWS `us-west-2` at `https://doable.farmaan.dev`, stacks in
  `infra/demo`.
- **Local** (`docker`, the default): the owner's Mac at `http://127.0.0.1:3000`, started by
  `infra/local/run.sh`.

## The shape

Production:

```text
Browser ──HTTPS──▶ CloudFront doable.farmaan.dev ──http + origin key──▶ ALB ──▶ web task (ECS Fargate)
   │                                                                          gateway.mjs :3000
   │                                                                            └─▶ TanStack Start (Nitro, loopback :3001)
   │                                                                                 ├─ ECS RunTask: one task per thread
   │                                                                                 │    └─ runtime/chat.mjs :8080 ─ Claude Code CLI ──▶ Anthropic
   │                                                                                 │                               └ Codex app-server ──▶ OpenAI (ChatGPT)
   │                                                                                 │       workspace: EFS access point per thread
   │                                                                                 ├─▶ DynamoDB doable-projects
   │                                                                                 ├─▶ Secrets Manager doable/web, doable/claude (task secrets)
   │                                                                                 ├─▶ GitHub (OAuth, repository checks)
   │                                                                                 └─▶ OpenRouter (dictation and read-aloud, only when OPENROUTER_API_KEY is set)
   └──iframe──▶ CloudFront *.preview.doable.farmaan.dev ──▶ ALB ──▶ gateway.mjs ──▶ thread task :5173
```

Local:

```text
Browser ──HTTP/SSE──▶ Web app (TanStack Start on Nitro, http://127.0.0.1:3000)
   │                     │  docker CLI: create/start one container per thread
   │                     │  loopback HTTP + bearer ──▶ runtime/chat.mjs (port 8080 in the container)
   │                     │                               ├─ Claude Code CLI ──▶ Anthropic (subscription token)
   │                     │                               └─ Codex app-server ──▶ OpenAI (ChatGPT sign-in)
   │                     ├─▶ DynamoDB Local (project records)
   │                     ├─▶ GitHub (OAuth, repository checks)
   │                     └─▶ OpenRouter (dictation and read-aloud, only when OPENROUTER_API_KEY is set)
   └──iframe──▶ http://localhost:<port> ──▶ the thread's dev server on port 5173
```

No model call goes through AWS, and Bedrock is never used. Claude Code talks to Anthropic with
the owner's subscription token, Codex to OpenAI with the owner's ChatGPT sign-in, and speech to
OpenRouter with a server-only key. CloudWatch Logs keeps `/doable/web` and `/doable/thread` for
three days; ECR holds the web and `doable-chat` images.

## Models

| Use                       | Model and settings                                                                                                                                                                                                                                                                                                 | Where                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| Claude agent              | Claude Code 2.1.330 and its native catalog; Claude Code's default when no model is picked                                                                                                                                                                                                                          | `runtime/Dockerfile.chat`                             |
| Codex agent               | Codex 0.169.0; `gpt-5.6-sol` when no model is picked and `model/list` offers it, with that model's default effort                                                                                                                                                                                                  | `runtime/Dockerfile.chat`, `codex-models.server.ts`   |
| Dictation and voice input | OpenRouter `openai/gpt-4o-mini-transcribe`, `language: "en"`, WebM or MP4 up to 10 MiB and 120 s                                                                                                                                                                                                                   | `routes/api.composer.transcription.ts`                |
| Read-aloud                | OpenRouter, tried in order: `elevenlabs/eleven-flash-v2.5` (voice `sarah`), `elevenlabs/eleven-turbo-v2.5` (`sarah`), `microsoft/mai-voice-2.1` (`en-US-Harper:MAI-Voice-2.1`), `mistralai/voxtral-mini-tts-2603` (`en_paul_neutral`); MP3, first that answers with audio; the browser's English voice as fallback | `features/voice/speech.server.ts`, `voice-session.ts` |

Model discovery sends no turn. For Claude the web runs `claude -p` in stream-json mode and sends
only the `initialize` control request (on Fargate inside the web task, whose image is built on
the chat image; locally in a short-lived container on the sandbox image with the token mounted
read-only), with a 45 s timeout. For Codex it runs `codex app-server` in a throwaway
`CODEX_HOME` and pages `model/list`, with a 20 s timeout, retried at most once a minute after a
failure. Both catalogs are cached for five minutes.

## Components

**Web app** (`apps/platform`). TanStack Start with SSR on Nitro's `node-server` preset. One
`QueryClient` in `app/router.tsx` owns server data. Server functions in
`features/projects/projects.functions.ts` serve project reads and writes, behind TanStack Start's
CSRF middleware (`app/start.ts`). `app/client.tsx` reloads the page once on `vite:preloadError`,
so an open tab picks up a new deploy instead of failing a navigation. Raw routes:

- `routes/api.projects.$projectId.chat.ts`: replay and live SSE of the thread journal, and send,
  edit, remove and stop.
- `routes/api.projects.$projectId.workbench.ts`: files, file reads, changes, preview and terminal.
- `routes/api.projects.warm.ts`: speculative start. Opening the new-thread page reserves one warm
  project id per owner for five minutes and starts its sandbox; `createWorkspaceProject` claims it
  with `warmId` on the first send (`features/projects/warm.server.ts`).
- `routes/api.models.ts`: Claude or Codex native model and effort discovery.
- `routes/api.codex.ts`: owner-only ChatGPT device sign-in and connection status.
- `routes/api.claude.ts`: owner-only pasted Claude setup token (connect, remove, status).
- `routes/api.composer.uploads.ts`, `routes/api.composer.uploads.$uploadId.ts` and
  `routes/api.composer.transcription.ts`: attachment upload, reading back an owner's own upload
  (images inline, other files as downloads) and dictation (also voice mode's speech-to-text).
- `routes/api.voice.speech.ts` (`features/voice/speech.server.ts`): one sentence of a reply as
  MP3 for voice mode's read-aloud, rate-limited per owner (120 a minute, 200,000 characters a UTC
  day) in process memory.
- `routes/api.auth.$.ts`: Better Auth.

**Gateway** (`infra/demo/gateway.mjs`, production only). The web container's entry point on port 3000. It answers the ALB health check, passes app-host requests carrying the app origin key to
Nitro on loopback port 3001, and serves `<thread>.preview.doable.farmaan.dev` for requests
carrying the preview origin key. A preview starts from a ten-minute HMAC claim link
(`?_doable=`), which the gateway exchanges for a `__Host-doable-preview` cookie scoped to that
thread's host. The cookie lasts one hour and is re-signed on any request with less than five
minutes left. The gateway finds the thread task through Nitro's loopback-only
`/_doable/preview-target`, strips upstream `Set-Cookie`, proxies HTTP and WebSocket to port 5173,
and posts `/preview-lease` to the runtime every 20 seconds while a preview response is open.

**Session and allowlist** (`features/auth/auth.server.ts`). Better Auth with GitHub as the only
provider and no database: an encrypted cookie session lasting eight hours. GitHub OAuth asks for
`public_repo`. Only the numeric GitHub ID in `DOABLE_GITHUB_ALLOWLIST` gets in, plus, while
reviewer mode is on, five reviewer email and password accounts (`features/auth/reviewers.server.ts`)
seeded into Better Auth's in-process memory store before each process's first reviewer sign-in.
Each reviewer is its own owner (`reviewer-<n>`) with server-enforced limits
(`features/projects/reviewer-limits.server.ts`: one running app, 30 sends a UTC day counted in a
`usage:turns:<day>` row, no GitHub token), runs Claude on a dedicated reviewer token and
cannot use the owner's Codex connection. See `CONTRACT.md` "Reviewer accounts".

**Projects** (`features/projects/store.server.ts`). A DynamoDB table keyed by `(ownerId, id)`:
`doable-projects` in production, DynamoDB Local in local dev. A project record holds the title,
timestamps, fixed thread agent and an optional `lastStatus`, written when the web observes a new
runtime status. A stopped sandbox shows `lastStatus` (a saved `working` shows as `failed`).
Transcript, preview and repository come from the sandbox. The Codex credential is a
`connection:codex` row in the same table.

**Sandboxes** (`features/projects/sandbox.server.ts` picks the driver).

- _Fargate_ (`sandbox-fargate.server.ts`). One ECS task per thread from the chat image
  (1 vCPU, 2 GB, ARM64), task definition family `doable-thread-<projectId>`, with its workspace on
  an EFS access point created per thread. RunTask marks thread tasks `startedBy: doable-thread`;
  at most five run outside judging, ten during judging (about $0.04 an hour each), and the web task is not
  counted. At the cap, a start retires an idle sandbox instead of failing: inside the admission
  chain it reads each running task's `/status`, posts `/retire` to the best candidate (never one
  with a turn, a queued prompt or use in the last 30 s; unclaimed warm sandboxes first, then
  unwatched ones, then the longest idle) and waits up to 45 s for ECS to stop it. The runtime
  exits only if it is still idle. Before that, a task ECS reports running whose runtime failed
  `/status` and `/ping` for two minutes is stopped with `ecs:StopTask`, and only after idle ones
  a turn silent for 20 minutes; the web role may call `ecs:StopTask` only on tasks in Doable's
  cluster. After a release a project's idle sandbox on an older image is retired and restarted on
  the current one when it is next opened. If every sandbox is busy, the chat
  relay answers 503 `x-doable-sandbox: busy` and the browser shows that on the message at once.
  Warm starts never retire. A thread page hidden for 60 s closes its event stream so a
  background tab does not keep a sandbox awake. Thread tasks accept ports 8080 and
  5173 only from the web security group. The runtime bearer is an HMAC of the project id with
  `DOABLE_SANDBOX_SECRET`. The web passes `DOABLE_THREAD_IDLE_MS` (default one hour) as
  `DOABLE_IDLE_MS`; the runtime exits after that long without use, and a sandbox whose journal is
  still empty (an unclaimed warm start) exits after at most ten minutes. Reopening the thread
  starts a new task on the same access point.
- _Docker_ (`sandbox-docker.server.ts`). One container per thread
  (`doable-local-thread-<projectId>`) from `runtime/Dockerfile.chat`, with its own workspace
  volume, network, runtime bearer and loopback ports for the runtime (8080) and the preview (5173).
  Restarting the web server does not stop a sandbox. After an image rebuild, the launcher replaces
  outdated containers and keeps their volumes.

**Runtime** (`runtime/chat.mjs`, `runtime/codex.mjs`, `runtime/workbench.mjs`,
`runtime/frames.mjs`, `runtime/preview-errors.mjs`, `runtime/retire.mjs`). Owns Claude Code and Codex app-server processes, the append-only journal at
`/mnt/workspace/chat/events.jsonl`, the app checkout at `/mnt/workspace/chat/app` and staged
attachments. A new workspace is seeded from `runtime/template` with `node_modules` as a symlink to
the image's preinstalled starter. Oversized Claude frames are compacted (image bytes dropped, tool
output trimmed) rather than dropped. One prompt can wait, editable, behind the active turn; a
prompt queued before the sandbox stopped is sent once recovery ends. Model and effort apply
between turns; the runtime resumes the saved conversation when it restarts the selected harness.
It polls the preview log every second and journals dev-server errors seen while no turn runs
(`preview-errors.mjs`), which the stage offers to fix in one click.
Turns never build, publish, commit or push on their own; agents do those only when asked, with
their tools.

The runtime serves an MCP endpoint at `/mcp` with one tool, `expose_app`, guarded by its own
per-boot token, never the runtime bearer. Claude and Codex call `mcp__doable__expose_app` to start the dev
server on port 5173; the runtime saves the command in `exposed-app.json` and journals an
`exposed-app` record, shown as an Open Preview card. On boot the runtime restarts the saved app,
running `npm install` first when the app's lockfile differs from the image starter's. Codex
app-server gets the server through `-c mcp_servers.doable.*` overrides, its token in an
environment variable and its tools approved up front.

**Races** ("Claude and Codex, side by side"). Two normal projects, one per agent, created in one
DynamoDB transaction with a shared `raceId` and their `raceSide`; each has its own sandbox,
journal and preview, and the race page (`routes/_authenticated/_workspace/race.$raceId.tsx`)
subscribes to both streams, each pausing on its own when the page is hidden. Keeping one side
removes the race fields from it and archives the other (`archived: true`, never listed), whose
sandbox gets a best-effort private `POST /retire` so it frees its slot; keeping both removes
the race fields from both. A race holds two of the five Fargate sandbox slots.

Codex app-server uses the sandbox's persistent Codex home for native thread history. The runtime
translates native notifications into the same transcript frames and calls native
`turn/interrupt` for Stop. The new-app picker starts a Codex app when the owner picks a Codex model;
ChatGPT is connected from the account menu's Connections dialog or the picker's Connect ChatGPT.

**UI** (`app/components`, `features/workspace/components`). Doable's shell, themes and
primitives:

- shadcn `Sidebar` (`components/ui/sidebar.tsx`) with day-grouped thread rows, search and the
  account menu (appearance, Connections and Sign out);
- each row's `SidebarStatusRing` with the agent's mark inside (a race is one pill ring with both
  marks);
- the app header (`app-header.tsx`) with the status ring, title, connection glyph, stage toggle
  and the thread menu (`task-menu.tsx`; Ship, behind a confirm dialog, in `task-ship.tsx`);
- error, not-found and per-route skeleton screens (`error-boundary.tsx`, `not-found.tsx`,
  `route-skeletons.tsx`);
- the transcript: markdown, tool activity groups, `TranscriptCard`, delivery notes on
  owner messages and image previews of attachments;
- the `InputGroup` composer with model picker (per-side pickers in a race), uploads and
  dictation;
- voice mode (`features/voice`): the WebGL flame orb (`voice-orb.tsx`, `orb-renderer.ts`,
  `orb-shader.ts`), the new-app page's Voice pill (`voice-mode-toggle.tsx`), the half-duplex
  loop (`voice-mode.ts`, `voice-session.ts`; hands-free stop in `voice-activity.ts`), the
  preview card and read-aloud (`read-aloud.ts`), for one app or a race (`?voice=true`);
- the workbench dock (Preview, Files, Changes, Terminal), which starts closed and remembers its
  state per thread for the session.

## Credentials

| Credential                      | Where it lives                                                                                                                      | Who can read it                                                                |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Claude subscription token       | Production: Secrets Manager `doable/claude`, injected into web and thread tasks. Local: `.amp/in/claude-token`, mounted per sandbox | The web server (model discovery), the runtime and every tool Claude runs       |
| Codex subscription credential   | Owner-keyed encrypted `connection:codex` record; web refresh                                                                        | Web server; only the access token is passed to the runtime and Codex in memory |
| Owner's Claude setup token      | Owner-keyed encrypted `connection:claude` record, pasted in Connections                                                             | Web server; the runtime and every tool Claude runs (in memory, not on disk)    |
| GitHub OAuth app secret         | Production: `doable/web`. Local: `.amp/in/local.env`                                                                                | The web server                                                                 |
| Better Auth secret              | Production: `doable/web`. Local: generated by the launcher                                                                          | The web server; also keys the connection credential encryption                 |
| `DOABLE_SANDBOX_SECRET`         | Production: `doable/web`                                                                                                            | The web server and gateway; derives runtime bearers and preview signatures     |
| App and preview origin keys     | Production: `doable/web`; CloudFront sends them as `x-doable-origin`                                                                | CloudFront and the gateway                                                     |
| Owner's GitHub token            | Better Auth account, sent to `POST /github`                                                                                         | The web server; held in sandbox memory for Claude                              |
| Runtime bearer                  | Production: HMAC per thread, in the RunTask override. Local: generated per sandbox                                                  | The web server, the gateway (production) and that sandbox                      |
| MCP token                       | Random per runtime boot, in Claude's MCP config and Codex app-server's `DOABLE_MCP_TOKEN`                                           | That runtime and its agent process (not Codex's shell tools)                   |
| `OPENROUTER_API_KEY` (optional) | Production: `doable/web` (`secrets.sh` writes it empty). Local: `.amp/in/local.env`                                                 | The web server (dictation and read-aloud)                                      |

Doable is single-owner, plus reviewer accounts while reviewer mode is on: their sandboxes hold
the dedicated `doable/claude-reviewer` token (locally `.amp/in/claude-token-reviewer`),
readable by their tools. Full-access sandbox tools must not be treated as isolated from
credentials held by other processes in the same sandbox. Keep the refresh token out of
the sandbox and move provider access outside tool reach before adding anyone else.

Reviewer credential selection is based on the authenticated owner passed into the sandbox
launcher, not on client input. Missing reviewer configuration never falls back to an owner
token. Existing containers/tasks with a different source are refused. The runtime bearer and
MCP token remain reachable to arbitrary code in that sandbox, and therefore authorize only
that sandbox. The Fargate task role cannot read Secrets Manager or DynamoDB, but its EFS
ClientMount/ClientWrite grant covers thread access points other than uploads; this is not
per-reviewer IAM isolation. The execution role, used by ECS rather than sandbox code, injects
the selected Claude secret. Read-only Connections protects management, not token use:
reviewer Codex is refused. Doable's message counter cannot constrain direct use of a
dedicated reviewer credential after it enters a sandbox.

At the end of judging, disable reviewer access, roll the web to pick up the changed secret, confirm reviewer tasks have stopped, and revoke the dedicated Claude token at its issuer. Changing Secrets Manager does not revoke a token. The web rechecks at boot and enforces the deadline outside the sandbox. Each reviewer Fargate launch holds a conditional DynamoDB slot until its task is confirmed gone; if a launch outcome is unknown, reconcile ECS task metadata before releasing that reservation. Never clear it just because a listing is empty.

## Data

- **Journal:** records of kind `message`, `frame`, `queue`, `exposed-app`, `preview-error`,
  `preview-error-cleared` and `end`, replayed by index. A preview error keeps a redacted summary
  and the last 60 lines of the preview log. Messages keep the prompt, model, effort and attachment references.
- **Uploads:** staged for 24 hours under the owner's directory in `DOABLE_UPLOAD_DIRECTORY` (the
  EFS `/uploads` access point in production, `.amp/in/local/uploads` locally), then copied into the
  thread workspace under `/mnt/workspace/chat/attachments` when sent. Claude gets the paths.
- **Workspace:** the app checkout with its own Git history, on the thread's EFS access point or
  Docker volume.

## Not built

- **Settings and Connections pages.** The sidebar footer has the account menu only; Connections
  is a dialog with the Claude Code (pasted setup token) and ChatGPT (Codex) connections.
- **Rewind and revisions.** Edit applies only to the queued prompt.
- **Preview sharing.** `preview-sharing-dialog.tsx` exists but is not mounted.

## Not yet verified in production

- The fixes in the current working tree are not deployed and have not been exercised in a
  browser.
- Codex apps from the UI: ChatGPT device sign-in, a Codex turn and mid-turn token refresh have
  not been exercised end to end.
- Preview sharing.
- Dictation and voice mode: `secrets.sh` writes the production OpenRouter key empty, so the mic,
  the Voice pill and read-aloud stay off until the key is added to `doable/web`. Whether it is
  set now was not checked from the repository.
