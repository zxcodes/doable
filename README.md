# Doable

Doable is an open-source, self-hosted Lovable clone that runs Claude Code with your Claude subscription or Codex with your ChatGPT subscription. Describe a web app in chat or by voice, watch the agent build it in a sandbox, and try it in a live preview.

[Local setup](infra/local/README.md) · [Architecture](docs/ARCHITECTURE.md) · [Demo deck source](apps/platform/public/deck)

There is no hosted instance. Run Doable on your own machine with your own credentials.

## Features

- **Build and iterate.** Send prompts, images, and files. Watch the agent's plan, commands, diffs, and terminal output alongside the live preview. Send preview errors back to the agent with **Fix it**.
- **Use your own subscriptions.** Run Claude Code with your Claude subscription or connect Codex with your ChatGPT account. Doable doesn't sell model credits.
- **Race Claude against Codex.** Send the same prompt to both, compare their live previews, and keep the version you prefer.
- **Build by voice.** Dictate prompts or switch to hands-free voice mode with read-aloud replies. Speech requires an OpenRouter key.
- **Keep your code.** Sandboxes preserve their workspace between sessions. **Ship** pushes to GitHub on request; it can create a public repository but does not host the generated app.

## Stack

- **Web:** TypeScript, React, TanStack Start and Query, Vite, Nitro, Tailwind CSS, and shadcn/ui. Code and diff views use `@pierre/trees` and `@pierre/diffs`.
- **Auth and storage:** Better Auth with GitHub OAuth, DynamoDB for project state, and persistent volumes for app files.
- **Local runtime:** Bun runs the sandbox service alongside the Claude Code and Codex CLIs. Local self-hosting uses Docker and DynamoDB Local.
- **AWS:** The [reference deployment](infra/demo) uses ECS Fargate for the platform and sandboxes, EFS for workspaces, DynamoDB for state, and CloudFront for previews. An [early prototype](https://github.com/zxcodes/doable/commit/76c6c0d5e4cd691f9bd0b4c2f4dbf92cfc00b1be) used Amazon Bedrock AgentCore Runtime.

The platform lives in [`apps/platform`](apps/platform), the sandbox service in [`runtime`](runtime), and the shared protocol and agent adapter in [`packages`](packages).

## Self-host locally

Follow the [local setup guide](infra/local/README.md) to configure GitHub OAuth, create a Claude setup token, and start Doable on macOS. No AWS account is required locally. Connect Codex in **Connections** after signing in if you want to use it or run a race.

Doable is built for a single trusted operator. Agent processes can access credentials in their sandbox, so run only prompts and code you trust. See the [security policy](SECURITY.md).

Doable is [MIT licensed](LICENSE). For changes, see [Contributing](CONTRIBUTING.md).
