# Security policy

## Report a vulnerability

Use **Report a vulnerability** on the repository's GitHub Security tab if available. If it isn't available, open an issue asking for a private contact channel without sharing vulnerability details. Don't include credentials or unredacted logs in any report.

In your private report, include the affected revision, whether it runs on Docker or Fargate, what is affected, and how maintainers can confirm the issue on their own instance. Test only on an instance you own or have permission to test.

## Deployment boundary

Doable is intended for a single trusted operator, not as a multi-tenant service or a way to run untrusted code. Agent processes can access credentials available inside their sandbox. Keep workspace sign-in restricted, and only run prompts and code you trust.
