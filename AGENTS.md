# Doable agent guidance

- Follow the [engineering rules](docs/AGENT-RULES.md), including browser, infrastructure, UI, and verification constraints.
- Use the [local self-hosting guide](infra/local/README.md) for setup. There is no hosted instance or mock login. The launcher uses Docker and DynamoDB Local and needs real GitHub OAuth and Claude credentials.
- Treat the AWS stacks in `infra/demo` as a reference deployment. Do not deploy them to verify local changes.
