#!/usr/bin/env bash
set -euo pipefail
set +x

fail() { printf '%s\n' "$*" >&2; exit 1; }
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
state=$root/.amp/in/local
env_file=${DOABLE_LOCAL_ENV_FILE:-$root/.amp/in/local.env}
token=${DOABLE_LOCAL_TOKEN_FILE:-$root/.amp/in/claude-token}
export DOABLE_LOCAL_REVIEWER_TOKEN_FILE=${DOABLE_LOCAL_REVIEWER_TOKEN_FILE:-$root/.amp/in/claude-token-reviewer}
image=${DOABLE_LOCAL_IMAGE:-doable-runtime:agent-chat}
dynamo_image=amazon/dynamodb-local:2.6.1
name=doable-local
origin=http://127.0.0.1:3000
chat=doable-local-chat

for file in "$env_file" "$token"; do
  [[ -s $file && ! -L $file && $(stat -f '%Lp' "$file") == 600 ]] || fail "Set $file (mode 600)"
done
# Parse dotenv without executing it. Forward only explicitly named settings.
auth() {
  node -e 'process.stdout.write(require("node:util").parseEnv(require("node:fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]] ?? "")' "$env_file" "$1"
}
client_id=$(auth GITHUB_CLIENT_ID)
client_secret=$(auth GITHUB_CLIENT_SECRET)
allowlist=$(auth DOABLE_GITHUB_ALLOWLIST)
[[ -n $client_id && -n $client_secret && $allowlist =~ ^[1-9][0-9]*$ ]] || fail 'Set GitHub OAuth settings and exactly one operator ID in local.env'
[[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]] || fail 'Use Node.js 24, matching Lambda'
[[ $(docker image inspect "$image" --format '{{.Os}}/{{.Architecture}}') == linux/arm64 ]] || fail 'Build the local ARM64 image first'
image=$(docker image inspect "$image" --format '{{.Id}}')
docker image inspect "$dynamo_image" >/dev/null || fail "Pull $dynamo_image first"
mkdir -p "$state"
if [[ ! -s $state/chat-session ]]; then uuidgen | tr '[:upper:]' '[:lower:]' > "$state/chat-session"; fi
if [[ ! -s $state/chat-authority ]]; then (umask 077; openssl rand -hex 32 > "$state/chat-authority"); fi
if [[ ! -s $state/sandbox-secret ]]; then (umask 077; openssl rand -hex 32 > "$state/sandbox-secret"); fi
if [[ ! -s $state/auth-secret ]]; then (umask 077; openssl rand -hex 32 > "$state/auth-secret"); fi
session=$(cat "$state/chat-session")
[[ $session =~ ^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$ ]] || fail 'Invalid local session UUID'
if [[ $# == 0 ]]; then
  env -u GITHUB_CLIENT_ID -u GITHUB_CLIENT_SECRET -u BETTER_AUTH_SECRET \
    TMPDIR="$state" NITRO_PRESET=node-server bun run build
  output=$root/apps/platform/.output
else
  [[ $# == 1 ]] || fail 'Usage: bash infra/local/run.sh [NITRO_NODE_SERVER_OUTPUT]'
  output=$(cd "$1" && pwd)
fi
[[ -f $output/server/index.mjs && -d $output/public && $(jq -er .preset "$output/nitro.json") == node-server ]] || fail 'Expected standalone Nitro node-server output'

if ! docker container inspect "$name-db" >/dev/null 2>&1; then
  docker run --pull=never -d --name "$name-db" -p 127.0.0.1::8000 \
    --user 0:0 --mount "type=volume,src=$name-db,dst=/data" \
    "$dynamo_image" -jar DynamoDBLocal.jar -sharedDb -dbPath /data -disableTelemetry >/dev/null
else
  docker start "$name-db" >/dev/null
fi

export DOABLE_CHAT_AUTHORITY
DOABLE_CHAT_AUTHORITY=$(cat "$state/chat-authority")
# Upgrade at launcher startup, never while serving a request. Preserve the old
# container for rollback; the replacement reuses the project-named volume.
containers=$(docker ps -a --format '{{.Names}}')
while IFS= read -r container; do
  if [[ $container != "$chat" && ! $container =~ ^doable-local-thread-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$ ]]; then
    continue
  fi
  read -r container_id container_image < <(docker inspect --format '{{.Id}} {{.Image}}' "$container")
  [[ $container_image != "$image" ]] || continue
  docker stop "$container" >/dev/null
  docker rename "$container" "$container-before-${container_id:0:12}"
done <<< "$containers"

if ! docker container inspect "$chat" >/dev/null 2>&1; then
  workspace="type=volume,src=$chat-$session,dst=/mnt/workspace"
  docker run --pull=never --rm --network none --user 0:0 --mount "$workspace" \
    --entrypoint chown "$image" 1000:1000 /mnt/workspace
  docker run --pull=never -d --name "$chat" -p 127.0.0.1::8080 -p 127.0.0.1::5173 \
    --mount "$workspace" --mount "type=bind,src=$token,dst=/run/secrets/doable-claude-token,readonly" \
    -e DOABLE_CHAT_AUTHORITY "$image" >/dev/null
else
  docker start "$chat" >/dev/null
fi

export AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2
export AWS_EC2_METADATA_DISABLED=true AWS_IGNORE_CONFIGURED_ENDPOINT_URLS=false AWS_MAX_ATTEMPTS=1
unset AWS_PROFILE AWS_DEFAULT_PROFILE AWS_SESSION_TOKEN AWS_ENDPOINT_URL DOABLE_RUNTIME_ARN NITRO_UNIX_SOCKET
export AWS_CONFIG_FILE=/dev/null AWS_SHARED_CREDENTIALS_FILE=/dev/null
AWS_ENDPOINT_URL_DYNAMODB="http://$(docker port "$name-db" 8000/tcp)"
unset AWS_ENDPOINT_URL_S3 DOABLE_LOCAL_RUNTIME_URL DOABLE_EXPORT_BUCKET
export AWS_ENDPOINT_URL_DYNAMODB
preview_port=$(docker port "$chat" 5173/tcp)
# Cookies ignore port numbers; use a different hostname from the OAuth app.
preview="http://localhost:${preview_port##*:}"
export DOABLE_LOCAL_SESSION_ID=$session DOABLE_LOCAL_PREVIEW_ORIGIN=$preview
runtime="http://$(docker port "$chat" 8080/tcp)"
export DOABLE_CHAT_URL=$runtime
export DOABLE_LOCAL_IMAGE=$image DOABLE_LOCAL_TOKEN_FILE=$token DOABLE_LOCAL_SANDBOX_SECRET
DOABLE_LOCAL_SANDBOX_SECRET=$(cat "$state/sandbox-secret")
export DOABLE_PROJECTS_TABLE=$name-projects
ddb() { aws --no-cli-pager --cli-connect-timeout 2 --cli-read-timeout 2 --endpoint-url "$AWS_ENDPOINT_URL_DYNAMODB" dynamodb "$@"; }
for ((i=0;i<20;i++)); do
  if ddb list-tables >/dev/null 2>&1; then break; fi
  sleep 1
done
table() {
  local table=$1 pk=$2 sk=$3
  if ! ddb describe-table --table-name "$table" >/dev/null 2>&1; then
    ddb create-table --table-name "$table" --billing-mode PAY_PER_REQUEST \
      --attribute-definitions "AttributeName=$pk,AttributeType=S" "AttributeName=$sk,AttributeType=S" \
      --key-schema "AttributeName=$pk,KeyType=HASH" "AttributeName=$sk,KeyType=RANGE" >/dev/null
  fi
}
table "$DOABLE_PROJECTS_TABLE" ownerId id
curl -fsS --retry 5 --retry-delay 1 --retry-all-errors --max-time 2 "$runtime/ping" >/dev/null

export NITRO_HOST=127.0.0.1 NITRO_PORT=3000 BETTER_AUTH_URL=$origin
export GITHUB_CLIENT_ID=$client_id GITHUB_CLIENT_SECRET=$client_secret DOABLE_GITHUB_ALLOWLIST=$allowlist
export OPENROUTER_API_KEY
OPENROUTER_API_KEY=$(auth OPENROUTER_API_KEY)
export BETTER_AUTH_SECRET
BETTER_AUTH_SECRET=$(cat "$state/auth-secret")
# Reviewer accounts (off unless local.env says DOABLE_REVIEWERS=on). The web refuses them without
# a password of 12+ characters and a future DOABLE_REVIEWERS_UNTIL; the password is never printed.
export DOABLE_REVIEWERS DOABLE_REVIEWER_PASSWORD DOABLE_REVIEWERS_UNTIL
DOABLE_REVIEWERS=$(auth DOABLE_REVIEWERS)
DOABLE_REVIEWERS=${DOABLE_REVIEWERS:-off}
[[ $DOABLE_REVIEWERS == on || $DOABLE_REVIEWERS == off ]] || fail 'Set DOABLE_REVIEWERS to on or off in local.env'
DOABLE_REVIEWER_PASSWORD=$(auth DOABLE_REVIEWER_PASSWORD)
DOABLE_REVIEWERS_UNTIL=$(auth DOABLE_REVIEWERS_UNTIL)
if [[ $DOABLE_REVIEWERS == on ]]; then
  (( ${#DOABLE_REVIEWER_PASSWORD} >= 12 )) || fail 'Set DOABLE_REVIEWER_PASSWORD (12+ characters) in local.env'
  [[ -n $DOABLE_REVIEWERS_UNTIL ]] || fail 'Set DOABLE_REVIEWERS_UNTIL (an ISO date) in local.env'
  printf 'Reviewer sign-in: on until %s (reviewer1-5@doable.farmaan.dev).\n' "$DOABLE_REVIEWERS_UNTIL"
fi
printf 'Doable: %s (project %s; local storage only).\n' "$origin" "$session"
exec node "$output/server/index.mjs"
