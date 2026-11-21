# Doable architecture

How Doable fits together today. `CONTRACT.md` is the wire contract between the web app, the
sandbox runtime and storage. `AGENTS.md` holds the rules, and `DESIGN.md` owns the UI. Update this
file when a change moves a boundary, a credential or a data owner.

Doable is a trimmed Doable: one owner chats with Claude Code about a React/Vite app, and each
thread gets its own sandbox, preview and workbench. It runs on the owner's Mac only. Nothing is
deployed, and the AWS account holds no Doable resource.

## The shape

```text
Browser ──HTTP/SSE──▶ Web app (TanStack Start on Nitro, http://127.0.0.1:3000)
   │                     │  docker CLI: create/start one container per thread
   │                     │  loopback HTTP + bearer ──▶ runtime/chat.mjs (port 8080 in the container)
   │                     │                               └─ Claude Code CLI ──▶ Anthropic (subscription token)
   │                     ├─▶ DynamoDB Local (project records)
   │                     ├─▶ GitHub (OAuth, repository checks)
   │                     └─▶ OpenRouter (dictation, only when OPENROUTER_API_KEY is set)
   └──iframe──▶ http://localhost:<port> ──▶ the thread's dev server on port 5173
```

No model call goes through AWS. Claude Code talks to Anthropic with the owner's subscription
token, and dictation talks to OpenRouter with a server-only key.

## Components

**Web app** (`apps/platform`). TanStack Start with SSR on Nitro's `node-server` preset, started by
`infra/local/run.sh`. One `QueryClient` in `app/router.tsx` owns server data. Server functions in
`features/projects/projects.functions.ts` serve project reads and writes. Raw routes:

- `routes/api.projects.$projectId.chat.ts`: replay and live SSE of the thread journal, and send,
  edit, remove and stop.
- `routes/api.projects.$projectId.workbench.ts`: files, file reads, changes, preview and terminal.
- `routes/api.models.ts`: Claude or Codex native model and effort discovery.
- `routes/api.codex.ts`: owner-only ChatGPT device sign-in and connection status.
- `routes/api.composer.uploads.ts` and `routes/api.composer.transcription.ts`: attachments and
  dictation.
- `routes/api.auth.$.ts`: Better Auth.

**Session and allowlist** (`features/auth/auth.server.ts`). Better Auth with GitHub as the only
provider and no database: an encrypted cookie session lasting eight hours. GitHub OAuth asks for
`public_repo`. Only the numeric GitHub ID in `DOABLE_GITHUB_ALLOWLIST` gets in.

**Projects** (`features/projects/store.server.ts`). DynamoDB Local, keyed by `(ownerId, id)`. A
project record holds the title, timestamps and fixed thread agent. Thread status, transcript, preview and repository come
from the sandbox.

**Sandboxes** (`features/projects/sandbox.server.ts`). One Docker container per thread
(`doable-local-thread-<projectId>`) from `runtime/Dockerfile.chat`, with its own workspace volume,
network, runtime bearer and loopback ports for the runtime (8080) and the preview (5173). Restarting
the web server does not stop a sandbox. After an image rebuild, the launcher replaces outdated
containers and keeps their volumes.

**Runtime** (`runtime/chat.mjs`, `runtime/codex.mjs`, `runtime/workbench.mjs`). Owns Claude Code and
Codex app-server processes, the
append-only journal at `/mnt/workspace/chat/events.jsonl`, the app checkout at
`/mnt/workspace/chat/app` (seeded from `runtime/template`), and staged attachments. One prompt can
wait, editable, behind the active turn. Model and effort apply between turns; the runtime resumes
the saved conversation when it restarts the selected harness. Turns never build, publish, commit or push on their
own; agents do those only when asked, with their tools.

Codex app-server uses the sandbox's persistent Codex home for native thread history.
The runtime translates native notifications into the same transcript frames and
calls native `turn/interrupt` for Stop. No model call goes through an AWS model service.

**UI** (`app/components`, `features/workspace/components`). Doable's shell, themes and
primitives: sidebar with thread rows and account menu, thread tabs, transcript, composer with model
picker, uploads and dictation, and the workbench dock (Preview, Files, Changes, Terminal). The dock
starts closed and remembers its state per thread for the session.

## Credentials

| Credential                      | Where it lives                                     | Who can read it                                                                |
| ------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------ |
| Claude subscription token       | `.amp/in/claude-token`, mounted per sandbox        | The runtime and every tool Claude runs                                         |
| Codex subscription credential   | Owner-keyed encrypted DynamoDB record; web refresh | Web server; only the access token is passed to the runtime and Codex in memory |
| GitHub OAuth app secret         | `.amp/in/local.env`                                | The web server                                                                 |
| Owner's GitHub token            | Better Auth account, sent to `POST /github`        | The web server; held in sandbox memory for Claude                              |
| Runtime bearer                  | Generated per sandbox                              | The web server and that sandbox                                                |
| `OPENROUTER_API_KEY` (optional) | `.amp/in/local.env`                                | The web server                                                                 |

Doable is single-owner. Full-access sandbox tools must not be treated as isolated from
credentials held by other processes in the same sandbox. Keep the refresh token out of
the sandbox and move provider access outside tool reach before adding anyone else.

## Data

- **Journal:** records of kind `message`, `frame`, `queue` and `end`, replayed by index. Messages
  keep the prompt, model, effort and attachment references.
- **Uploads:** staged under `.amp/in/local/uploads/<owner>` for 24 hours, then copied into the
  thread volume under `/mnt/workspace/chat/attachments` when sent. Claude gets the paths.
- **Workspace:** the app checkout with its own Git history, on the thread volume.

## Not built

- **Hosting.** The web app reaches sandboxes through the local `docker` CLI, so it only runs where
  Docker runs. `infra/web` (Lambda) and `infra/data` (DynamoDB tables) predate the Docker sandbox and
  have no sandbox host to talk to. Deploying needs a sandbox host chosen first, within the AWS rules in
  `AGENTS.md`.
- **Settings and Connections pages.** The sidebar footer has the account menu (Sign out) and an
  Appearance menu only.
- **Rewind and revisions.** Edit applies only to the queued prompt.

## What has run

All on the owner's Mac at `http://127.0.0.1:3000`, release `52dfb76`:

- Signed-in turns with Haiku Low, including an attached CSV that Claude read.
- Thread tabs, per-thread workbench state, Files with highlighting, Changes diffs, code blocks with
  Wrap and Copy, and the model picker at desktop and phone widths.
- Not yet run: live dictation (no OpenRouter key), Sign out, light themes and touch in the
  workbench, and switching models within an existing conversation.
