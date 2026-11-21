# Doable AgentCore runtime

Step 5 adapted the `lovable-aws-spike` HTTP runtime and Vite template. The owner removed both deployments. Current verification is local only; do not deploy, invoke a Bedrock model, or create AWS resources.

## Local agent chat

`Dockerfile.chat` builds `doable-runtime:agent-chat` on top of `doable-runtime:subscription-local`.
An empty `/mnt/workspace/chat/app` starts with the React/Vite template, its installed dependencies,
and a seed Git commit. Existing workspaces are not overwritten. The agent starts `npm run dev`
on port 5173 and redirects its output to `/mnt/workspace/chat/preview.log`; no turn publishes or
automatically commits the app.

The owner-authorized workbench relay reads the following bearer-protected runtime endpoints:

- `GET /preview` checks whether the sandbox serves HTTP on port 5173. The relay supplies the
  browser's separate loopback origin; it does not serve preview content or proxy Vite WebSockets.
- `GET /files?tree` reads a bounded recursive listing. `GET /files?path=…&read` reads one bounded
  text file. Plain `GET /files?path=…` continues to list immediate children.
- `GET /changes` compares the working files (including untracked files) with `HEAD` via a temporary
  Git index. It returns the baseline commit, captured tree, per-file patches and truncation flags.
- `GET /terminal` returns the latest 64 KiB of captured dev-server output. This is read-only, not a
  shell or an inventory of arbitrary processes. Commands not redirected to the log are not shown.
- `GET /events?after=N` sends `event: ready` with `{}` after replay, before live records. That event
  is not journaled and does not advance the replay cursor.

## Web API contract

Use `InvokeAgentRuntime` in `us-west-2`, `qualifier: "DEFAULT"`, `contentType: "application/json"`, `accept: "text/event-stream"`. Authorize the project before calling and use the same server-owned `runtimeSessionId` (e.g. a UUID) for all its turns. Send UTF-8 `{"prompt":"…"}` to edit or `{}` to probe without involving Claude. The JSON body limit is 16,000 bytes. There are no GitHub credentials or DynamoDB fields.

Each SSE frame is `event: <name>\ndata: <JSON>\n\n`. Every payload includes integer `serverMs`, elapsed since the runtime accepted the request.

| Event       | Payload besides `serverMs`                                                                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `accepted`  | `bootId`                                                                                                                                                                       |
| `workspace` | `bootId`, `restored`, `role`, `arch`, `cwd`, `conversation` (nullable), `claude`, `packages`, `installed`, `gitSha` and `committedPackages` (nullable before the first commit) |
| `claude`    | `frame`: raw Claude Code `stream-json` frame                                                                                                                                   |
| `repairing` | `error`: bounded diagnostic from the failed install/build; at most one per edit, followed by another sequence of `claude` frames                                               |
| `published` | `buildMs`, `build` (stdout tail), `bucket`, `keys`, `url`, `gitSha` (full SHA-1), `revisionId` (UUID)                                                                          |
| `failed`    | `error`: failure message                                                                                                                                                       |

Only `published` means an edit succeeded; a Claude `result` alone does not. `failed` is terminal; EOF without either terminal means the outcome is unknown, not that a retry is safe. A probe succeeds on `workspace` and clean EOF. The local HTTP server refuses a concurrent invocation with 409 before opening SSE. Use the published `url` verbatim; it names one revision, not a mutable latest path. `gitSha` identifies a local sandbox commit, not a GitHub push. An upload error after committing can leave a local commit without a published preview.

### Workbench data (local candidate)

On that same invocation route and authorized session, `{ "op": "list", "path": "" }` lists the root, while `{ "op": "read", "path": "src/main.jsx" }` reads a file. Inspection requires the same trusted-operator flag and project UUID header as editing. It returns one `files {path,entries:[{path,kind}],truncated}` or `file {path,content,bytes}` event and EOF; denied, missing, and unsupported paths return `failed`. Inspection never initializes a workspace. List returns at most 200 immediate children; read accepts UTF-8 text up to 128 KiB and rejects links, special files, blocked paths, and content whose encoded response would exceed the budget. Blocked names are not a general-purpose secret scanner; keep credentials outside generated source.

Edits retain the single repair. Each attempted npm phase emits `build-output {attempt,phase,stdout,stderr,ok,truncated}` with 8 KiB tails. Before the terminal event, `changes {files:[{path,status,additions,deletions,patch,truncated}],truncated}` compares the final source with the pre-turn working tree, including prior uncommitted state in the baseline. `status` is `A`, `M`, or `D`; binary line counts are null; a patch beyond the budget is null, not partial text. Change capture reports at most 40 files and uses a temporary Git index without staging in the real index. Every SSE frame includes `serverMs` and is strictly smaller than 256 KiB. The former Doable `sourceHash` was not a tree identifier and was removed; use `published.gitTreeSha` for the committed tree. The Step 4 spike is unchanged.

The candidate image (not deployed) also emits `published.exportKey` and `published.gitTreeSha`. The key is `commits/<project UUID>/<revisionId>/<gitSha>.json`. AgentCore forwards the authorized `runtimeSessionId` in `X-Amzn-Bedrock-AgentCore-Runtime-Session-Id`; no project ID or credentials are accepted in the payload. The web publisher resolves the key from its authorized project and revision record, reads the configured private bucket with signed `GetObject`, checks the size and key, and verifies the reconstructed tree against `gitTreeSha` before publishing. The runtime exports the committed tree, not the working directory: `{"files":[{"path":"…","mode":"100644","contentBase64":"…"}]}`. Empty trees and `100755` are supported; symlinks, gitlinks, and noncanonical paths are rejected. Limits are 2,000 files and 25 MiB of encoded JSON. An export failure stops publication before any preview writes; a later preview failure can leave an unreferenced private export.

Export bucket: `doable-runtime-exports-280545917044-us-west-2`. Publisher IAM needs only `s3:GetObject` on `arn:aws:s3:::doable-runtime-exports-280545917044-us-west-2/commits/*`. Runtime grants itself no read, list, or delete; the deploy script configures Block Public Access, TLS-only and create-only writes, and no CloudFront origin. S3 default SSE-S3 applies. Exports incur separate S3 request and storage costs; no automatic deletion is configured.

## Run and verify

Run from the Doable root with Docker buildx. The ARM64 image runs Claude Code 2.1.330. Each Claude invocation allows Read, Edit, Write, Glob, and Grep, at most eight agent turns, and a 4,096-token output setting. A repair resumes the same Claude conversation.

```bash
bash runtime/check.sh
docker buildx build --platform linux/arm64 --load -t doable-runtime:subscription-local runtime
bash runtime/prove-subscription.sh
```

The owner generates a subscription credential with `claude setup-token` and saves it as a single line in `.amp/in/claude-token` (mode `600`). Do not put it in chat, Docker environment arguments, or Git. The proof mounts it read-only and verifies a fresh turn's committed source and built preview assets against a loopback storage stub. It uses no AWS resources. `runtime/prove.sh` is disabled because it exercised the removed Bedrock path. The deployment state under `.amp/in/runtime/deployment/280545917044` describes deleted resources; archive or clear it before any future approved deployment. Secret provisioning in managed AgentCore is not implemented.

## Historical Step 5 proof (resources deleted)

`arn:aws:bedrock-agentcore:us-west-2:280545917044:runtime/doable_runtime-UMKjz79neE`, `DEFAULT` version 3. ECR image digest: `sha256:b05fabe823d075c9e6ae22bfa85f8c798b1b9cc2add4dff00d40a2ff8ecbe0c1`. CloudFront distribution: `E3SZJ4OK9F9U7O`. S3 bucket: `doable-runtime-280545917044-us-west-2`.

- **Package turn:** The cold probe showed no Nano ID dependency. Sonnet 4.5 streamed before the build (first content delta at 3.782 s), added `nanoid@5.1.6`, and the same-session probe read the dependency from Git commit `5aad3a8d3743b3ae0ec040749391d6fb62035753`. [The preview](https://dv9njs23b5l9h.cloudfront.net/previews/75b131ee-7a36-4c82-907c-8a9619dbc33c/index.html) published at 16.505 s from the SDK call and rendered a 12-character Nano ID in Chromium. CloudFront returned HTTP 200 and unauthenticated S3 returned HTTP 403.
- **Repair turn:** The same session made a deliberate unresolved import. It emitted one `repairing` event, ran Claude again, and published [a second revision](https://dv9njs23b5l9h.cloudfront.net/previews/9cd598b5-1306-4b2f-b51d-9060a76465b6/index.html) at commit `8ce2351d966fddbb8f773973cebeba3925342c2f`. Fetching the original URL afterwards returned byte-for-byte identical HTML.
- The raw traces are in `.amp/in/runtime/evidence/1f351ebf-dbc3-4a8c-87ac-69973bd323d4/`. The previous run failed at Git's ownership check on the AgentCore mount; the current image allowlists only `/mnt/workspace/app` for its Git subprocesses.

## Boundaries

- Reuse the same session ID to resume the project and Claude conversation. The [managed session mount](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-filesystem-configurations.html) survives stop/resume but expires after 14 days without an invocation and resets on a version update. Neither GitHub restore nor turn persistence nor retry deduplication is implemented here.
- The S3 origin is private; CloudFront viewer URLs are public to anyone with the link. Do not place secrets in a preview. The links share a single preview origin, separate from the web API. S3 is billed for stored revisions and requests, and CloudFront for viewer requests and transfer.
- **Trusted operator only.** Edits require `DOABLE_TRUSTED_OPERATOR_EDITS=yes` and a subscription token. Only the Claude subprocess receives `CLAUDE_CODE_OAUTH_TOKEN`; npm does not inherit it. The explicit build script and Vite config still run as the same UID and can read the mounted secret, harness state, and credentials available to that UID. Redaction and the literal staged-file check are accidental-leak guards, not isolation. Do not use this with other users or untrusted source. The runtime role has no DynamoDB, GitHub, or Bedrock model access.
