# Doable: set up, run and use

**Live:** https://doable.farmaan.dev · **Deck:** https://doable.farmaan.dev/deck (public, no login) · Video and slides: in the submission zip

Doable is an app builder: describe an app by typing or by voice, and a real coding agent (Claude Code or Codex) builds it in its own sandbox with a live preview. You can race both agents on one prompt and keep the better app. It runs on the user's own Claude or ChatGPT subscription, not credits.

**About the video:** The demo video (in the submission zip) runs 7:00 at normal speed, a little over the 5-minute guideline. It is one continuous, unedited walkthrough of the live product (sign-in, voice mode, building an app, a Claude vs Codex race, preview); please watch it through, since the live site has no reviewer login.

Internal engineering rules for coding agents working on this repo are in `docs/AGENT-RULES.md`.

## Read this first: what a reviewer can and cannot run

- **The live site signs in with GitHub and only admits the owner's account.** There is no public or test login yet (reviewer accounts are built but not shipped; see "Not finished"). Without the owner you can view `/deck` and the sign-in page; use the video for the full product.
- **Running locally needs real credentials; there is no mock mode.** You need a GitHub OAuth app (free, 2 minutes) and a Claude subscription token from `claude setup-token` (Claude Pro/Max). No API key is bundled. With those, the whole product runs on one machine with Docker.

## Prerequisites

| Tool                 | Version                                                 |
| -------------------- | ------------------------------------------------------- |
| Bun                  | 1.4.4                                                   |
| Node                 | 24                                                      |
| Docker               | any recent (arm64 or amd64)                             |
| AWS CLI v2, jq, curl | used only against DynamoDB Local with dummy credentials |
| Claude Code CLI      | to run `claude setup-token` once                        |

No database to install: DynamoDB Local runs in Docker. No AWS account is needed locally.

## Environment and keys

Copy `.env.example` to `.amp/in/local.env` (mode 600) and fill in:

| Variable                                   | Required | What                                                                                                          |
| ------------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------- |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | yes      | GitHub OAuth app; homepage `http://127.0.0.1:3000`, callback `http://127.0.0.1:3000/api/auth/callback/github` |
| `DOABLE_GITHUB_ALLOWLIST`                  | yes      | your numeric GitHub user id (the only account allowed in)                                                     |
| `OPENROUTER_API_KEY`                       | no       | dictation, voice mode, read-aloud; without it those are hidden                                                |

Save the one-line output of `claude setup-token` to `.amp/in/claude-token` (mode 600). Codex is optional: connect ChatGPT inside the app (Connections).

## Install and start

```bash
bun install
mkdir -p .amp/in && cp .env.example .amp/in/local.env && chmod 600 .amp/in/local.env   # then fill it in
claude setup-token > .amp/in/claude-token && chmod 600 .amp/in/claude-token             # keep only the token line
docker pull amazon/dynamodb-local:2.6.1
docker build -f runtime/Dockerfile.chat -t doable-runtime:agent-chat runtime            # sandbox image, a few minutes
bash infra/local/run.sh                                                                 # builds and serves the web app
```

- Web app: **http://127.0.0.1:3000** (one process; no separate front end or workers).
- DynamoDB Local: started or reused by the launcher. No seed data; the workspace starts empty.
- Each app gets its own Docker container; its preview is served on a separate `localhost` port shown in the Preview tab.
- Details and troubleshooting: `infra/local/README.md`. Checks: `bun run check`, `bun test apps/platform packages`, `bash runtime/check.sh`.

## Logins

One user type: the owner. Sign in with the GitHub account whose id is in `DOABLE_GITHUB_ALLOWLIST`. There are no other roles and no test accounts.

## Journeys to try

1. **Build an app by typing.** Sign in → "What are we building?" → type "A tip calculator with a bill amount, tip % buttons and a per-person split" → Enter. Watch the start checklist, then the agent's plan, commands and file edits stream in. The Preview tab opens when the app is up.
2. **Follow up and inspect.** Ask "Make the buttons green". Open the Code, Changes and Terminal tabs to see files, the diff and the dev-server log.
3. **Fix it.** Ask the agent to import a file that doesn't exist; when the preview errors, a notice appears with **Fix it**, which sends the error back to the agent.
4. **Race.** On the new-app page open the model picker → "Claude and Codex, side by side" (needs ChatGPT connected in Connections). Pick a model per side, send one prompt, compare both previews, send a follow-up to both, then **Keep this one**.
5. **Voice mode** (needs `OPENROUTER_API_KEY` and a microphone). Click the **Voice** pill, tap the orb, say what to build and pause. The reply streams under the orb; say "show me the app" to open the preview; turn on **Read replies aloud**.
6. **Connections.** Account menu → Connections: connect Codex with the ChatGPT device code, or paste your own Claude token.
7. **Ship.** In an app, **Ship** pushes the app's git repo to your GitHub.
8. **Sidebar.** Each app shows its agent's mark inside a status ring (working, ready, failed); idle apps sleep and wake when reopened.
9. **Deck.** `/deck` (ten slides, arrow keys).

## Simulated, mocked or not finished

- Nothing is mocked: agents, previews, speech and GitHub are all real, which is why real credentials are required.
- **No reviewer/test login** on the live site or locally; single owner only. Reviewer accounts with usage limits are built but not reviewed or deployed.
- No hosted publish, no database integration for generated apps, no visual editing, no teams.
- Voice mode is half-duplex (speak, pause, it answers); no interruption, and your words appear after you stop.
- Production (`infra/demo`, AWS ECS Fargate, EFS, DynamoDB, CloudFront) caps running sandboxes at 5.
- A generated app's agent can read the Claude token inside its own sandbox; run only prompts you trust.
