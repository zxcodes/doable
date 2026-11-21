# Doable AgentCore runtime

Step 5 adapts the `lovable-aws-spike` HTTP runtime and Vite template. It has its own AgentCore runtime, execution role, ECR image, S3 bucket, and CloudFront distribution; no spike or workshop resources are required at runtime.

## Web API contract

Use `InvokeAgentRuntime` in `us-west-2`, `qualifier: "DEFAULT"`, `contentType: "application/json"`, `accept: "text/event-stream"`. Authorize the project before calling and use the same server-owned `runtimeSessionId` (e.g. a UUID) for all its turns. Send UTF-8 `{"prompt":"…"}` to edit or `{}` to probe without involving Claude. The JSON body limit is 16,000 bytes. There are no GitHub credentials or DynamoDB fields.

Each SSE frame is `event: <name>\ndata: <JSON>\n\n`. Every payload includes integer `serverMs`, elapsed since the runtime accepted the request.

| Event       | Payload besides `serverMs`                                                                                                                                                                               |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accepted`  | `bootId`                                                                                                                                                                                                 |
| `workspace` | `bootId`, `restored`, `role`, `arch`, `cwd`, `conversation` (nullable), `sourceHash`, `claude`, `packages`, `installed`; Doable adds `gitSha` and `committedPackages` (nullable before the first commit) |
| `claude`    | `frame`: raw Claude Code `stream-json` frame                                                                                                                                                             |
| `repairing` | `error`: bounded diagnostic from the failed install/build; at most one per edit, followed by another sequence of `claude` frames                                                                         |
| `published` | `sourceHash`, `buildMs`, `build` (stdout), `bucket`, `keys`, `url`, `gitSha` (full SHA-1), `revisionId` (UUID)                                                                                           |
| `failed`    | `error`: failure message                                                                                                                                                                                 |

Only `published` means an edit succeeded; a Claude `result` alone does not. `failed` is terminal; EOF without either terminal means the outcome is unknown, not that a retry is safe. A probe succeeds on `workspace` and clean EOF. The local HTTP server refuses a concurrent invocation with 409 before opening SSE. Use the published `url` verbatim; it names one revision, not a mutable latest path. `gitSha` identifies a local sandbox commit, not a GitHub push. An upload error after committing can leave a local commit without a published preview.

## Run and verify

Run from the Doable root with AWS CLI v2, the `aws-hackathon` profile for account `280545917044`, Docker buildx, jq, and curl. No host package-manager command is needed. The image uses ARM64 and Claude Code 2.1.330 with the exact `us.anthropic.claude-sonnet-4-5-20250929-v1:0` Bedrock profile. Each Claude invocation allows Read, Edit, Write, Glob, and Grep, at most eight agent turns, and a 4,096-token output setting. A repair is a separate invocation of the same model, resuming the same Claude conversation.

```bash
bash runtime/deploy.sh
bash runtime/prove.sh
```

The scripts write deployment records and proof traces under `.amp/in/runtime/`. The proof uses a fresh session, checks the package is absent before the prompt, confirms the model provider and a `published` event, reads the dependency back from the exact Git commit, and checks CloudFront HTTP 200 and unsigned S3 HTTP 403. The proof runner pipes temporary AWS credentials only into a disposable local SDK client container; they are not forwarded in the invocation. Keep the deployment records to reuse the existing resources. Do not set `UPDATE_DOABLE_RUNTIME=yes` casually: AWS resets managed session storage on version changes. No teardown is included or run.

## Live proof

`arn:aws:bedrock-agentcore:us-west-2:280545917044:runtime/doable_runtime-UMKjz79neE`, `DEFAULT` version 3. ECR image digest: `sha256:b05fabe823d075c9e6ae22bfa85f8c798b1b9cc2add4dff00d40a2ff8ecbe0c1`. CloudFront distribution: `E3SZJ4OK9F9U7O`. S3 bucket: `doable-runtime-280545917044-us-west-2`.

- **Package turn:** The cold probe showed no Nano ID dependency. Sonnet 4.5 streamed before the build (first content delta at 3.782 s), added `nanoid@5.1.6`, and the same-session probe read the dependency from Git commit `5aad3a8d3743b3ae0ec040749391d6fb62035753`. [The preview](https://dv9njs23b5l9h.cloudfront.net/previews/75b131ee-7a36-4c82-907c-8a9619dbc33c/index.html) published at 16.505 s from the SDK call and rendered a 12-character Nano ID in Chromium. CloudFront returned HTTP 200 and unauthenticated S3 returned HTTP 403.
- **Repair turn:** The same session made a deliberate unresolved import. It emitted one `repairing` event, ran Claude again, and published [a second revision](https://dv9njs23b5l9h.cloudfront.net/previews/9cd598b5-1306-4b2f-b51d-9060a76465b6/index.html) at commit `8ce2351d966fddbb8f773973cebeba3925342c2f`. Fetching the original URL afterwards returned byte-for-byte identical HTML.
- The raw traces are in `.amp/in/runtime/evidence/1f351ebf-dbc3-4a8c-87ac-69973bd323d4/`. The previous run failed at Git's ownership check on the AgentCore mount; the current image allowlists only `/mnt/workspace/app` for its Git subprocesses.

## Boundaries

- Reuse the same session ID to resume the project and Claude conversation. The [managed session mount](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-filesystem-configurations.html) survives stop/resume but expires after 14 days without an invocation and resets on a version update. Neither GitHub restore nor turn persistence nor retry deduplication is implemented here.
- The S3 origin is private; CloudFront viewer URLs are public to anyone with the link. Do not place secrets in a preview. The links share a single preview origin, separate from the web API. S3 is billed for stored revisions and requests, and CloudFront for viewer requests and transfer.
- Use only for trusted operator prompts until generated builds are isolated from runtime credentials. The build child receives a limited environment and dependency lifecycle scripts are disabled, but the application build script and Vite config execute code in the same microVM. The execution role is scoped to Doable preview writes, Sonnet 4.5 and runtime infrastructure. The GitHub OAuth token must not enter this microVM.
- **Step 7 proposal, not implemented:** Write a bounded, self-contained `git bundle` at publication time to a separate private S3 bucket with no CloudFront origin, keyed by the server-owned project ID and `revisionId`/`gitSha`. Enforce create-only writes (`If-None-Match: *`), a fixed byte limit (e.g. 25 MiB) and short retention. Grant the runtime write-only access and the publisher IAM read access. The publisher resolves the key from an owned revision record, checks type/length and that the imported commit matches `gitSha`, fetches it into a clean bare repository without checking out or executing workspace files, then pushes the exact commit without force. OAuth remains in the publisher. A later runtime fetch alone cannot recover a revision after session expiry or a redeploy. The bundle bounds transfer and preserves Git identity; it does not isolate arbitrary code from the existing AWS role.
