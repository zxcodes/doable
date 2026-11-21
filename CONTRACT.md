# Doable turn contract

## AgentCore → web

Invoke AgentCore `DEFAULT` with `contentType: application/json`, `accept: text/event-stream`, a stable UUID `runtimeSessionId`, and `{ "prompt": "…" }`. An empty object is an operator probe, not a turn. A busy session returns HTTP 409. Each SSE record has `event: <name>` and `data: <JSON object>` with integer `serverMs`.

- `accepted`: `{ bootId }`; `workspace`: readiness information.
- `claude`: `{ frame }`, a raw Claude Code stream-json frame. The web adapter maps this to `agent: { harness: "claude", frame }` before interpreting it. The parser owns conversion to transcript items; routes do not inspect provider fields.
- `repairing`: optional nonterminal `{ error }` describing the failed build before the single retry.
- `build-output`: `{ attempt, phase, stdout, stderr, ok, truncated }` for each completed install or build phase, with bounded output tails.
- `changes`: `{ files: [{ path, status, additions, deletions, patch, truncated }], truncated }`, compared with the pre-turn working tree, including when a build fails.
- `published`: `{ url, buildMs, gitSha, revisionId, exportKey, gitTreeSha }`. `url` is an immutable CloudFront preview; the trusted web server reads the exact private export key and verifies its Git tree before publishing. The legacy spike may send `sourceHash`; the Doable runtime does not.
- `failed`: `{ error }`. An edit ending without `published` or `failed` is a transport failure.

The current harness is Claude Code authenticated with the trusted operator's subscription. Without its local secret file, edits fail closed; there is no Bedrock model path. No client-selected model or credentials. GitHub credentials are never sent to the runtime.

For trusted workspace inspection, invoke the same session with `{ op: "list", path: "" }` or `{ op: "read", path: "src/main.jsx" }`. The runtime sends one `files` or `file` event (or `failed`) and closes the stream. Paths are project-relative; links, blocked names, binary content, and reads over 128 KiB are rejected. Busy sessions return 409.

## Project and turn records

`Project` has `ownerId` (authenticated GitHub account ID), `id` (UUID, also the AgentCore session ID), `title`, `createdAt`, and `updatedAt` (ISO timestamps). It may have `repository` (`owner/name`) and `preview` (most recent successful revision). The primary key is `(ownerId, id)`.

`Turn` belongs to `(ownerId, projectId)` with an `id` (UUID), `prompt`, `startedAt`, `status` (`running`, `published`, `failed`), optional `finishedAt` and `error`, and optional `preview`. Its durable transcript is an ordered log of bounded events, not an in-memory browser stream. Use `(ownerId#projectId, turnId)` to address a run; log events use a monotonically increasing index. An interrupted run must not take the previous successful preview away.

`Preview` is `{ url, revisionId, gitSha, buildMs }`. Store GitHub commit links separately if the publisher cannot preserve the sandbox commit SHA. Preview frames must not share the Doable application origin. Owner identity is resolved server-side and must never come from client JSON.

## Ownership

- `apps/platform/app/features/turns/`: streaming route handling and transcript adapter; `/api/turn` is operator-only until the authenticated path is ready.
- `apps/platform/app/features/projects/`: DynamoDB storage and domain schemas; `infra/data/` provisions its tables.
- `apps/platform/app/features/auth/`, `apps/platform/app/features/github/`: OAuth and GitHub publication; `/api/auth/$` serves Better Auth.
- `runtime/`: AgentCore server, image, and runtime provisioning. `infra/web/`: Lambda hosting. One owner edits shared dependency and deploy files.
