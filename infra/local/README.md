# Run Doable on the Mac without AWS resources

This is local development. Production runs on AWS from [`infra/demo`](../demo) (`foundation.yaml`, `service.yaml`, `deploy.sh`); see [the architecture](../../docs/ARCHITECTURE.md).

Use Node 24, Bun, Docker, AWS CLI v2, jq and curl from the repository root. The CLI calls only DynamoDB Local with dummy credentials. GitHub OAuth and Claude subscription auth are real. Chat does not publish, commit, or push as a side effect of a message.

1. Set up a GitHub OAuth app with homepage `http://127.0.0.1:3000` and callback `http://127.0.0.1:3000/api/auth/callback/github`.
2. In `.amp/in/local.env` (mode `600`), set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and `DOABLE_GITHUB_ALLOWLIST` (one numeric GitHub ID). Optionally set `OPENROUTER_API_KEY` to turn on composer dictation; without it the mic stays hidden. For reviewer accounts set `DOABLE_REVIEWERS=on`, `DOABLE_REVIEWER_PASSWORD` (12+ characters) and `DOABLE_REVIEWERS_UNTIL` (an ISO date); left out, reviewer mode is off. The launcher generates the Better Auth secret separately.
3. Save the one-line output of `claude setup-token` to `.amp/in/claude-token` (mode `600`). Do not paste either secret into chat or commit it.

```bash
docker pull amazon/dynamodb-local:2.6.1
docker build --platform linux/arm64 -f runtime/Dockerfile.chat -t doable-runtime:agent-chat runtime
bash infra/local/run.sh
```

Open `http://127.0.0.1:3000`. The launcher builds Nitro's production `node-server` output, or takes the path to an existing output as its sole argument. It starts or reuses DynamoDB Local. Each new chat creates its own Docker container and matching `doable-local-thread-<project UUID>` workspace volume and network. The preview uses a separate `localhost` port forwarded to that sandbox's port 5173. Restarting the web server does not stop Claude, the preview, or the database. If Docker stops a sandbox, reopening its thread starts that same container and reads its existing journal; ask the agent to restart the dev server if needed. The original single-chat proof workspace and earlier published-revision projects are kept on disk.

Use only trusted prompts and source: generated code runs as the runtime user and can read the mounted Claude token even though npm does not inherit it. No Bedrock model permission or credential is needed.

After rebuilding the image, restart the launcher when no turns are running. It stops chat containers on the old image and retains them under `-before-<container ID>` names. Doable starts their replacements on the selected image with the same workspace and journal volumes. The agent needs to restart any dev server that was running before the upgrade.
