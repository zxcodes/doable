# Self-host Doable locally

The macOS launcher runs Doable on your own machine with Docker and DynamoDB Local. It binds the app and previews to loopback, and requires no AWS account. The AWS CLI only talks to DynamoDB Local with dummy credentials. GitHub and Claude authentication are real; there is no mock mode.

## Prerequisites

- Node.js 24, Bun 1.4.4, Docker with `linux/arm64` support, AWS CLI v2, `jq`, and `curl`.
- A GitHub account and a Claude subscription with access to `claude setup-token` in the Claude Code CLI.

## Configure credentials

1. [Create a GitHub OAuth app](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app) with homepage `http://127.0.0.1:3000` and callback `http://127.0.0.1:3000/api/auth/callback/github`.
2. From the repository root, copy the [environment template](../../.env.example):

   ```bash
   mkdir -p .amp/in
   cp .env.example .amp/in/local.env
   chmod 600 .amp/in/local.env
   ```

   Set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and `DOABLE_GITHUB_ALLOWLIST` (your numeric GitHub user ID, not your username). Optionally set `OPENROUTER_API_KEY` for dictation, voice mode, and read-aloud.

3. Run `claude setup-token`. Save only the token line to `.amp/in/claude-token` and set its permissions with `chmod 600 .amp/in/claude-token`. Don't paste credentials into chat or commit them.

## Start Doable

```bash
bun install --frozen-lockfile
docker pull amazon/dynamodb-local:2.6.1
docker build --platform linux/arm64 -f runtime/Dockerfile.chat -t doable-runtime:agent-chat runtime
bash infra/local/run.sh
```

Open <http://127.0.0.1:3000> and sign in with the allowlisted GitHub account. Try asking for a tip calculator with a bill amount, tip percentage, and per-person split. When the agent starts the dev server, open **Preview**. To use Codex, connect your ChatGPT account from **Connections**.

## Runtime notes

The launcher builds the Nitro `node-server` output, or accepts the path to an existing output as its sole argument. It starts or reuses DynamoDB Local. Each app gets a Docker container and a persistent workspace volume. The preview uses a separate `localhost` port forwarded to sandbox port 5173.

Restarting the web server does not stop the sandbox or database. Reopen a stopped sandbox's thread to start it again; ask the agent to restart the dev server if needed. See the [security policy](../../SECURITY.md) before running agent-generated code.

After rebuilding the image, restart the launcher when no turns are running. It stops chat containers on the old image and retains them under `-before-<container ID>` names. Doable starts their replacements on the selected image with the same workspace and journal volumes. The agent needs to restart any dev server that was running before the upgrade.
