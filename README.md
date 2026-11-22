# Doable

Describe an app. A real coding agent builds it in its own Linux sandbox while you watch.

**Live:** <https://doable.farmaan.dev> (single owner for now)

Doable takes [Lovable](https://lovable.dev) as the bar and changes what sits behind the chat:

- **Your subscription, not credits.** The agent is Claude Code on **your own Claude
  subscription** or Codex on **your own ChatGPT subscription**, so you pay for the machine the
  agent runs on, not for tokens. A sandbox is a 1 vCPU / 2 GB ARM Fargate task, about $0.04 an
  hour while it's awake.
- **A real agent in a real sandbox.** The actual Claude Code or Codex CLI runs in its own Linux
  box with a shell, a dev server and a workspace that survives sleep.
- **A glass box.** Every plan step, command, diff and terminal line is on screen.
- **Races.** The same prompt builds with Claude and Codex side by side; keep the better one.
- **Voice mode.** Build by talking, with replies read aloud.
- **Your repo.** Ship pushes to a GitHub repository that is yours from the first commit.

## What it does

- **Chat to build.** Describe the app; the agent plans, asks questions when it needs to, edits
  files, runs commands and starts the dev server. Every step, diff and terminal line is visible.
- **Studio layout.** Chat on the left; the stage (Preview, Code, Changes, Terminal) opens when the
  app is up, or whenever you ask. Phones switch between Chat and Preview.
- **Real sandboxes.** One sandbox per app with its workspace on disk. New apps start in about 36 s
  with a live checklist of the real start phases; idle apps sleep and come back with their dev
  server running.
- **Bring attachments.** Images and files go to the agent; images get thumbnails and a viewer.
- **Claude or Codex.** Pick the agent for a new app, then the model and effort per message. Both
  agents get the same plan checklist, questions, diffs and terminal rows, and both start the dev
  server through Doable's `expose_app` MCP tool, so the preview outlives the turn.
- **Connections.** From the account menu: paste a `claude setup-token` token so Claude apps run on
  your own Claude Pro or Max plan (without one they use Doable's server token), and sign in with
  ChatGPT once for Codex. Tokens are stored encrypted per account and only ever reach the sandbox
  in memory; if Claude refuses your token, the turn says so and Connections asks you to reconnect.
- **Ship.** The agent creates a public GitHub repository and pushes, on request. The repo is
  yours from the first commit.

- **Claude vs Codex, side by side.** Pick "Both" and the same prompt builds in two sandboxes, one
  per agent, with both previews live and a model picker per side. Ask both for changes, then keep
  one (or both); the other is archived and its sandbox freed.
- **Voice mode.** Flip the Voice pill on the new-app page and build by talking. A WebGL flame orb
  listens hands-free (half duplex: it stops after 1.3 s of silence once you spoke), your sentence
  goes to the agent as a normal message, its reply and steps run as captions, and it listens again
  when the turn ends. A card shows the running preview; say "show me the app" to open it. Replies
  can be read aloud in a natural voice as they stream (the browser's own voice is the fallback).
  Races work in voice mode too. Speech uses the OpenRouter key; the agent is still your Claude or
  Codex.
- **Fix it.** When the dev server reports an error, one click sends the error and the end of the
  terminal log to the agent.
- **Status at a glance.** Each sidebar row is a status ring with the agent's mark inside; a race
  is one pill ring with both marks.
- **The deck.** The hackathon slides are served at [`/deck`](https://doable.farmaan.dev/deck).

## Models

No model is reached through AWS or Bedrock. Every call uses a credential the owner supplies.

| Use                       | Model                                                                                                                                                                                                                                         | Credential                                                                           | Configured in                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Claude apps               | Whatever Claude Code 2.1.330 offers; its default unless picked                                                                                                                                                                                | Your `claude setup-token` token (Connections), else the server token `doable/claude` | `runtime/Dockerfile.chat` (CLI pin); catalog from Claude Code's `initialize` |
| Codex apps                | `gpt-5.6-sol` by default; any model Codex 0.169.0 lists                                                                                                                                                                                       | ChatGPT sign-in (device code, Connections)                                           | `features/projects/codex-models.server.ts` (`PREFERRED_CODEX_MODEL`)         |
| Dictation and voice input | `openai/gpt-4o-mini-transcribe`, language pinned to `en`                                                                                                                                                                                      | `OPENROUTER_API_KEY` (optional)                                                      | `routes/api.composer.transcription.ts`                                       |
| Read-aloud (voice mode)   | `elevenlabs/eleven-flash-v2.5` (voice `sarah`), `elevenlabs/eleven-turbo-v2.5` (`sarah`), `microsoft/mai-voice-2.1` (`en-US-Harper:MAI-Voice-2.1`), `mistralai/voxtral-mini-tts-2603` (`en_paul_neutral`); MP3, first that answers with audio | `OPENROUTER_API_KEY` (optional)                                                      | `features/voice/speech.server.ts`                                            |

- Without `OPENROUTER_API_KEY` the mic and voice mode stay hidden. Read-aloud speaks one sentence
  at a time (at most 1,000 characters each), 120 requests a minute and 200,000 characters a UTC
  day per owner; past that, or when a sentence fails, the browser's own English voice reads.
- A Codex message without a model runs `gpt-5.6-sol` when Codex's `model/list` offers it (else
  Codex's own default), with that model's default effort. A Claude message without a model runs
  Claude Code's default.
- Model lists come from the agents themselves without a turn: Claude Code's `initialize` and
  Codex app-server's `model/list`, each cached for five minutes.

## How it fits together

```text
Browser ─▶ CloudFront ─▶ ALB ─▶ web (ECS Fargate: gateway + TanStack Start)
                                   ├─ RunTask ─▶ one Fargate task per app (runtime + Claude Code or Codex)
                                   │               └─ EFS access point per app (the workspace)
                                   ├─ DynamoDB doable-projects (apps, encrypted connections)
                                   ├─ Secrets Manager doable/web, doable/claude; ECR; CloudWatch Logs
                                   └─ OpenRouter (speech-to-text and read-aloud, outside AWS)
Preview iframe ─▶ <app>.preview.doable.farmaan.dev ─▶ gateway (signed, sliding cookie) ─▶ app :5173
```

Agent model calls go straight from the sandbox to Anthropic or OpenAI on your subscription;
speech goes from the web server to OpenRouter. None goes through AWS. Locally the same app runs one Docker container per app instead of Fargate.

Details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Wire contract between web, runtime and
storage: [`CONTRACT.md`](CONTRACT.md).

## Reviewer access

For the hackathon review, five reviewer logins can sign in on the sign-in page's "Reviewer
sign-in" form while reviewer mode is on: `reviewer1@doable.farmaan.dev` to
`reviewer5@doable.farmaan.dev`, all with one shared password. Each reviewer has their own apps
(each login has separate apps). Claude apps run on Doable's dedicated reviewer token.
Reviewers cannot use the owner's ChatGPT connection; Codex and races are unavailable to them.
Each login gets one running app, 10 new apps and 30 messages per UTC day. Reopening an idle app does not use a creation. The account menu shows remaining messages. Reviewers cannot ship to GitHub, upload attachments or use the owner's funded voice services.

Reviewer mode is off unless the web server has `DOABLE_REVIEWERS=on`,
`DOABLE_REVIEWER_PASSWORD` (12+ characters) and `DOABLE_REVIEWERS_UNTIL` (an ISO date; access
ends after that UTC day). Turning it off or passing the date closes sign-in and signs every
reviewer out on their next request. Locally, put the three in `.amp/in/local.env`; in
production they are keys of the `doable/web` secret (see [`CONTRACT.md`](CONTRACT.md) "Reviewer
accounts").

## Stack (and opinions)

| Choice                                                     | Instead of                           | Why                                                                                    |
| ---------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------- |
| Vite 8.3 (Rolldown)                                        | webpack                              | Fast builds, one bundler for dev and prod                                              |
| React 19.3 + React Compiler 1.0                            | hand-written `useMemo`/`useCallback` | The compiler memoises; humans stop guessing                                            |
| TanStack Start 1.169, Router 1.170, Query 5.107 on Nitro 3 | ad-hoc fetch + state                 | One `QueryClient` owns server data; loaders only warm the cache; type-safe routes; SSR |
| TypeScript 7 (native) + tsrs 0.25                          | `tsc` in a separate step             | Type-aware linting inside oxlint, strict, no casts to keep inferred types              |
| Oxlint 1.94 + Oxfmt 0.78                                   | ESLint + Prettier                    | Fast, with custom rules for the design system; warnings fail; suppressions are banned  |
| Zod 4.6                                                    | trusting input                       | Validation at every trust boundary                                                     |
| shadcn 4.23 + Radix + Tailwind 4.3 + Hugeicons 4.4         | bespoke components                   | Primitives own appearance, consumers own placement (enforced by `@shadcn/lint`)        |
| Better Auth 1.7                                            | rolling auth                         | GitHub OAuth (plus reviewer passwords), cookie session, no database                    |
| TanStack AI 1.4 + Mediabunny 1.66                          | a bespoke upload format              | Dictation input and SSE output; real audio duration checked before any spend           |
| Bun 1.4.4                                                  | npm + node scripts                   | Package manager, test runner and the sandbox runtime (`Bun.serve`)                     |
| knip + husky                                               | hope                                 | Dead code fails CI; pre-commit runs every check                                        |

## Repository

```text
apps/platform/       TanStack Start web app (routes, features, UI primitives)
packages/protocol/   Shared transcript and contract types
packages/agent-drivers/  Claude Code frame adapter
runtime/             Sandbox runtime (chat.mjs, Codex adapter, workbench reads, image)
apps/platform/public/deck/  The hackathon deck, served at /deck
infra/demo/          AWS stacks and deploy script (production)
infra/local/         Local launcher (Docker sandboxes, DynamoDB Local)
docs/                Architecture
```

House rules for humans and agents live in [`AGENTS.md`](AGENTS.md); the visual contract is
[`DESIGN.md`](DESIGN.md). Every UI change starts as a mock in `.amp/mocks/`.

## Run it locally

You need Node 24, Bun, Docker, the AWS CLI, jq and curl, a GitHub OAuth app and a Claude
subscription token (`claude setup-token`). An OpenRouter key is optional and turns on dictation
and voice mode. Full steps: [`infra/local/README.md`](infra/local/README.md).

```bash
bun install
docker pull amazon/dynamodb-local:2.6.1
docker build --platform linux/arm64 -f runtime/Dockerfile.chat -t doable-runtime:agent-chat runtime
bash infra/local/run.sh   # http://127.0.0.1:3000
```

## Check

```bash
bun run check       # oxfmt, oxlint (type-aware), no lint suppressions
bun run typecheck
bun run knip
bash runtime/check.sh
```

The pre-commit hook runs all of them.

## Deploy

Production is AWS `us-west-2` (stacks `doable-demo` and `doable-demo-service`).
`infra/demo/deploy.sh` deploys from a clean checkout: it builds and pushes both images to ECR,
updates the stacks and leaves DNS alone if it's already right. It never prints secrets; set them
once with `infra/demo/secrets.sh`, which writes `doable/web` with an empty `OPENROUTER_API_KEY`
(add the key to that secret to turn speech on) and `doable/claude` from `.amp/in/claude-token`.

## Honest limits

- Single owner, plus time-boxed reviewer accounts. The agent's tools can read the credentials
  inside its sandbox (the dedicated reviewer Claude token, and in a Codex app the owner's current ChatGPT
  access token), so reviewer mode stays off outside a review window, and opening Doable to other
  people needs credential isolation first.
- No hosted publish, database integration or visual editing yet; Ship goes to a public GitHub repo.
- At most five sandboxes run at once outside judging, ten during judging (an owner race takes two); when full, the longest-idle one is put to
  sleep (never one that's mid-turn or about to get its first message). A sandbox that stopped
  answering is stopped first; a turn silent for 20 minutes only when nothing idle can make room. A
  sandbox sleeps after an hour without use, and an unclaimed warm start after ten minutes. After a
  release, an idle app's sandbox moves to the new image the next time it is opened.

## Credits

Benchmarked against [Lovable](https://lovable.dev). Agents:
[Claude Code](https://www.anthropic.com/claude-code) and [Codex](https://github.com/openai/codex).
Code views by Pierre (`@pierre/diffs`, `@pierre/trees`).
