# Contributing to Doable

Start with the [local setup guide](infra/local/README.md). For a bug report, include what you expected, what happened, and the shortest steps to reproduce it. If relevant, include the agent and model, whether you're on Docker or Fargate, and a redacted log excerpt. Report security issues through the [security policy](SECURITY.md), not a public issue.

For a pull request, keep the change focused and say what you verified. Open an issue first for larger changes, especially those that affect authentication, credentials, or sandbox behavior. Don't include tokens, `.amp/in` files, or unredacted logs.

Run checks from the repository root:

```bash
bun install --frozen-lockfile
bun run check
bun run typecheck
bun run knip
bun test apps/platform packages
bash runtime/check.sh
```

`bun run check` formats and applies lint fixes; review the resulting diff. See the [engineering rules](docs/AGENT-RULES.md) for change-specific checks, the [design contract](DESIGN.md) for UI changes, and the [platform contract](CONTRACT.md) before changing the web, runtime, or storage boundaries.
