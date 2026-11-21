#!/usr/bin/env bash
set -euo pipefail
set +x

root=$(cd "$(dirname "$0")/.." && pwd)
token=$root/.amp/in/claude-token
image=${1:-doable-runtime:subscription-local}
extra=()
fixture_token=
container=
cleanup() {
  if [[ -n $container ]]; then docker stop -t 2 "$container" >/dev/null 2>&1 || true; fi
  if [[ -n $fixture_token ]]; then rm -f -- "$fixture_token"; fi
}
trap cleanup EXIT
if [[ ${2:-} == --offline-fixture ]]; then
  extra=(--network none --mount "type=bind,src=$root/runtime/fixtures/claude,dst=/tmp/fixture/claude,readonly"
    --env PATH=/tmp/fixture:/usr/local/bin:/usr/bin:/bin)
  mkdir -p "$root/.amp/in"
  fixture_token=$(mktemp "$root/.amp/in/claude-fixture.XXXXXX")
  token=$fixture_token
  printf '%s\n' sk-ant-oat01-synthetic-fixture > "$token"
fi
[[ -s $token && ! -L $token && $(stat -f '%Lp' "$token") == 600 ]] || {
  echo 'Save the setup-token result in .amp/in/claude-token (mode 600), never in chat.' >&2
  exit 1
}

# Only the CLI contacts its subscription provider; this harness has no real AWS credentials.
container=$(docker run --pull=never --rm -d ${extra[@]+"${extra[@]}"} --tmpfs /mnt/workspace:exec,uid=1000,gid=1000 \
  --mount "type=bind,src=$token,dst=/run/secrets/doable-claude-token,readonly" \
  -e AWS_ACCESS_KEY_ID=local -e AWS_SECRET_ACCESS_KEY=local \
  -e AWS_ENDPOINT_URL=http://127.0.0.1:8081 -e AWS_EC2_METADATA_DISABLED=true \
  -e DOABLE_TRUSTED_OPERATOR_EDITS=yes -e PREVIEW_BUCKET=doable-local-preview \
  -e EXPORT_BUCKET=doable-local-export -e PREVIEW_DOMAIN=localhost \
  --entrypoint node "$image" --input-type=module -e '
    import { createServer } from "node:http";
    const artifacts = new Map();
    createServer(async (req, res) => {
      const path = new URL(req.url, "http://localhost").pathname;
      if (req.method === "PUT") {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        artifacts.set(path, Buffer.concat(chunks));
        return res.end();
      }
      if (req.method === "GET") {
        const object = artifacts.get(path);
        return object ? res.end(object) : res.writeHead(404).end();
      }
      res.setHeader("Content-Type", "text/xml");
      res.end("<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>arn:aws:iam::280545917044:role/doable-local-proof</Arn></GetCallerIdentityResult></GetCallerIdentityResponse>");
    }).listen(8081, "127.0.0.1");
    await import("./server.mjs");
  ')

docker exec -i "$container" node --input-type=module - <<'JS'
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";

const origin = "http://127.0.0.1:8080";
const store = "http://127.0.0.1:8081";
for (let attempt = 0; attempt < 20; attempt++) {
  if (await fetch(`${origin}/ping`).then((res) => res.ok, () => false)) break;
  await setTimeout(250);
}
const session = randomUUID();
const marker = `Subscription proof ${randomUUID().slice(0, 8)}`;
const res = await fetch(`${origin}/invocations`, {
  method: "POST",
  headers: { "x-amzn-bedrock-agentcore-runtime-session-id": session },
  body: JSON.stringify({ prompt: `Change only the primary heading in src/main.jsx to the exact text ${marker}.` }),
  signal: AbortSignal.timeout(300_000),
});
assert.equal(res.status, 200);
const stream = await res.text();
const token = (await readFile("/run/secrets/doable-claude-token", "utf8")).trim();
assert(!stream.includes(token), "Credential must not appear in the event stream");
const events = stream.trim().split("\n\n").map((record) => {
  const [event, data] = record.split("\n");
  return { event: event.slice(7), value: JSON.parse(data.slice(6)) };
});
for (const { event, value } of events) {
  if (event !== "claude" || value.frame.type === "result") {
    console.log(event, value.serverMs, "ms", event === "failed" || event === "repairing" ? value.error : "");
  }
}
assert(events.some(({ event, value }) => event === "claude" && value.frame.type === "result" && !value.frame.is_error));
const terminal = events.at(-1);
assert.equal(terminal.event, "published");
const { keys, exportKey, gitSha } = terminal.value;
assert.match(gitSha, /^[0-9a-f]{40}$/);
const readObject = async (bucket, key) => {
  const object = await fetch(`${store}/${bucket}/${key}`);
  assert.equal(object.status, 200);
  return object.text();
};
const exported = JSON.parse(await readObject("doable-local-export", exportKey));
const source = exported.files.find((file) => file.path === "src/main.jsx");
assert(Buffer.from(source.contentBase64, "base64").toString().includes(marker));
await readObject("doable-local-preview", keys.find((key) => key.endsWith("/index.html")));
const js = await Promise.all(keys.filter((key) => key.endsWith(".js")).map((key) => readObject("doable-local-preview", key)));
assert(js.some((asset) => asset.includes(marker)));
console.log(`Verified committed source and preview bundle at ${gitSha}`);
JS
