# Run Doable on the Mac without AWS resources

Use Node 24, Bun, Docker, AWS CLI v2, jq and curl from the repository root. The CLI calls only DynamoDB Local with dummy credentials. GitHub OAuth and Claude subscription auth are real; Doable creates **public** repositories.

1. Set up a GitHub OAuth app with homepage `http://127.0.0.1:3000` and callback `http://127.0.0.1:3000/api/auth/callback/github`.
2. In `.amp/in/local.env` (mode `600`), set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and `DOABLE_GITHUB_ALLOWLIST` (comma-separated numeric GitHub IDs). The launcher generates the Better Auth secret separately.
3. Save the one-line output of `claude setup-token` to `.amp/in/claude-token` (mode `600`). Do not paste either secret into chat or commit it.

```bash
docker pull amazon/dynamodb-local:2.6.1
docker buildx build --platform linux/arm64 --load -t doable-runtime:subscription-local runtime
bash infra/local/run.sh
```

Open `http://127.0.0.1:3000`. The launcher builds Nitro's production `node-server` output, or takes the path to an existing output as its sole argument. It runs a single project session and keeps the workspace, local database, and built revisions in Docker volumes on shutdown. Preview files load from `http://127.0.0.1:3012`; committed tree exports are served on a separate local storage endpoint and are not exposed by the preview server. The stand-ins are not production services and do not validate AWS IAM or CloudFront behavior. DynamoDB Local does not reproduce managed transaction conflicts.

Use only trusted prompts and source: generated code runs as the runtime user and can read the mounted Claude token even though npm does not inherit it. No Bedrock model permission or credential is needed.
