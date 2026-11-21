#!/usr/bin/env bash
set -euo pipefail
set +x

fail() { printf '%s\n' "$*" >&2; exit 1; }
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
state=$root/.amp/in/local
env_file=${DOABLE_LOCAL_ENV_FILE:-$root/.amp/in/local.env}
token=${DOABLE_LOCAL_TOKEN_FILE:-$root/.amp/in/claude-token}
image=${DOABLE_LOCAL_IMAGE:-doable-runtime:subscription-local}
dynamo_image=amazon/dynamodb-local:2.6.1
name=doable-local
origin=http://127.0.0.1:3000
preview=http://127.0.0.1:3012

for file in "$env_file" "$token"; do
  [[ -s $file && ! -L $file && $(stat -f '%Lp' "$file") == 600 ]] || fail "Set $file (mode 600)"
done
# Parse dotenv without executing it. Only these three settings cross into the web process.
auth() {
  node -e 'process.stdout.write(require("node:util").parseEnv(require("node:fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]] ?? "")' "$env_file" "$1"
}
client_id=$(auth GITHUB_CLIENT_ID)
client_secret=$(auth GITHUB_CLIENT_SECRET)
allowlist=$(auth DOABLE_GITHUB_ALLOWLIST)
[[ -n $client_id && -n $client_secret && $allowlist =~ ^[1-9][0-9]*(,[1-9][0-9]*)*$ ]] || fail 'Set GitHub OAuth settings and numeric allowlist in local.env'
[[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]] || fail 'Use Node.js 24, matching Lambda'
[[ $(docker image inspect "$image" --format '{{.Os}}/{{.Architecture}}') == linux/arm64 ]] || fail 'Build the local ARM64 image first'
docker image inspect "$dynamo_image" >/dev/null || fail "Pull $dynamo_image first"
mkdir -p "$state"
reuse=false
if [[ ${1:-} == --reuse-containers ]]; then reuse=true; shift; fi
if ! $reuse; then
  mkdir "$state/lock" || fail 'Local stack already running or left a stale lock'
fi
network=
cleanup() {
  if [[ -n $network ]]; then
    docker rm -f "$name-runtime" "$name-objects" "$name-db" >/dev/null 2>&1 || true
    docker network rm "$network" >/dev/null 2>&1 || true
  fi
  if ! $reuse; then rmdir "$state/lock"; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ ! -s $state/session ]]; then uuidgen | tr '[:upper:]' '[:lower:]' > "$state/session"; fi
if [[ ! -s $state/auth-secret ]]; then (umask 077; openssl rand -hex 32 > "$state/auth-secret"); fi
session=$(cat "$state/session")
[[ $session =~ ^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$ ]] || fail 'Invalid local session UUID'
if [[ $# == 0 ]]; then
  env -u GITHUB_CLIENT_ID -u GITHUB_CLIENT_SECRET -u BETTER_AUTH_SECRET \
    TMPDIR="$state" NITRO_PRESET=node-server bun run build
  output=$root/apps/platform/.output
else
  [[ $# == 1 ]] || fail 'Usage: bash infra/local/run.sh [--reuse-containers] [NITRO_NODE_SERVER_OUTPUT]'
  output=$(cd "$1" && pwd)
fi
[[ -f $output/server/index.mjs && -d $output/public && $(jq -er .preset "$output/nitro.json") == node-server ]] || fail 'Expected standalone Nitro node-server output'

if ! $reuse; then
network=$(docker network create "$name")
docker run --pull=never -d --name "$name-db" --network "$network" -p 127.0.0.1::8000 \
  --user 0:0 --mount "type=volume,src=$name-db,dst=/data" \
  "$dynamo_image" -jar DynamoDBLocal.jar -sharedDb -dbPath /data -disableTelemetry >/dev/null
docker run --pull=never -d --name "$name-objects" --network "$network" --network-alias objects \
  -p 127.0.0.1::8081 -p 127.0.0.1:3012:8082 --user 0:0 \
  --mount "type=volume,src=$name-objects,dst=/objects" \
  --mount "type=bind,src=$root/infra/local/objects.mjs,dst=/opt/doable/objects.mjs,readonly" \
  --entrypoint node "$image" objects.mjs >/dev/null

workspace="type=volume,src=$name-$session,dst=/mnt/workspace"
docker run --pull=never --rm --network none --user 0:0 --mount "$workspace" \
  --entrypoint chown "$image" 1000:1000 /mnt/workspace
docker run --pull=never -d --name "$name-runtime" --network "$network" -p 127.0.0.1::8080 \
  --mount "$workspace" --mount "type=bind,src=$token,dst=/run/secrets/doable-claude-token,readonly" \
  -e AWS_ACCESS_KEY_ID=local -e AWS_SECRET_ACCESS_KEY=local -e AWS_REGION=us-west-2 \
  -e AWS_EC2_METADATA_DISABLED=true -e AWS_ENDPOINT_URL=http://objects:8081 \
  -e DOABLE_TRUSTED_OPERATOR_EDITS=yes -e "DOABLE_LOCAL_PREVIEW_ORIGIN=$preview" \
  -e PREVIEW_BUCKET=doable-local-preview -e EXPORT_BUCKET=doable-local-export "$image" >/dev/null
fi

export AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2
export AWS_EC2_METADATA_DISABLED=true AWS_IGNORE_CONFIGURED_ENDPOINT_URLS=false AWS_MAX_ATTEMPTS=1
unset AWS_PROFILE AWS_DEFAULT_PROFILE AWS_SESSION_TOKEN AWS_ENDPOINT_URL DOABLE_RUNTIME_ARN NITRO_UNIX_SOCKET
export AWS_CONFIG_FILE=/dev/null AWS_SHARED_CREDENTIALS_FILE=/dev/null
AWS_ENDPOINT_URL_DYNAMODB="http://$(docker port "$name-db" 8000/tcp)"
AWS_ENDPOINT_URL_S3="http://$(docker port "$name-objects" 8081/tcp)"
export AWS_ENDPOINT_URL_DYNAMODB AWS_ENDPOINT_URL_S3
export DOABLE_LOCAL_SESSION_ID=$session DOABLE_LOCAL_PREVIEW_ORIGIN=$preview
runtime="http://$(docker port "$name-runtime" 8080/tcp)"
export DOABLE_LOCAL_RUNTIME_URL="$runtime/invocations"
export DOABLE_PROJECTS_TABLE=$name-projects DOABLE_TURNS_TABLE=$name-turns DOABLE_EXPORT_BUCKET=doable-local-export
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
table "$DOABLE_TURNS_TABLE" pk sk
curl -fsS --retry 5 --retry-delay 1 --retry-all-errors --max-time 2 "$runtime/ping" >/dev/null

export NITRO_HOST=127.0.0.1 NITRO_PORT=3000 BETTER_AUTH_URL=$origin
export GITHUB_CLIENT_ID=$client_id GITHUB_CLIENT_SECRET=$client_secret DOABLE_GITHUB_ALLOWLIST=$allowlist
export BETTER_AUTH_SECRET
BETTER_AUTH_SECRET=$(cat "$state/auth-secret")
printf 'Doable: %s (project %s; local storage only).\n' "$origin" "$session"
node "$output/server/index.mjs"
