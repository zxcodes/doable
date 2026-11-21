#!/usr/bin/env bash
echo 'Disabled: historical Bedrock model proof. Verify the subscription path locally instead.' >&2
exit 1
source "$(dirname -- "$0")/common.sh"
arn=$(jq -er .agentRuntimeArn "$state/runtime.json")
session=$(uuidgen | tr '[:upper:]' '[:lower:]')
evidence=../.amp/in/runtime/evidence
out="$evidence/$session"
mkdir -p "$out"
printf '%s\n' "$session" > "$evidence/latest-session.txt"

run() {
  local mode=$1 label=$2; shift 2
  awsx configure export-credentials --format process |
    docker run --rm -i -e DOABLE_PROOF_CREDENTIALS_STDIN=1 "$name:local" node invoke.mjs "$arn" "$session" "$mode" "$@" |
    tee "$out/$label.jsonl"
}

run probe cold
jq -se 'any(.[]; .event == "workspace" and .restored == false and .gitSha == null and .packages.nanoid == null and .installed == true)' "$out/cold.jsonl" >/dev/null
run edit package 'Add the exact npm dependency nanoid@5.1.6 to package.json. In src/main.jsx, set the heading to "Doable package proof" and render a separate line with "Revision code: " followed by nanoid(12) imported from nanoid. Leave the existing layout and styles alone. Edit only package.json and src/main.jsx; the runtime updates the lockfile, builds, and commits.'
jq -se 'any(.[]; .event == "claude" and .frame.type == "result" and .frame.is_error == false and .frame.modelUsage["us.anthropic.claude-sonnet-4-5-20250929-v1:0"].provider == "bedrock")' "$out/package.jsonl" >/dev/null
published=$(jq -cer 'select(.event == "published" and (.gitSha | test("^[0-9a-f]{40}$")))' "$out/package.jsonl")
sha=$(jq -er .gitSha <<< "$published")
url=$(jq -er .url <<< "$published")
prefix=$(jq -er '"previews/" + .revisionId + "/"' <<< "$published")
jq -e --arg prefix "$prefix" --arg bucket "$bucket" '.bucket == $bucket and (.keys | index($prefix + "index.html") != null) and all(.keys[]; startswith($prefix))' <<< "$published" >/dev/null

run probe committed
jq -se --arg sha "$sha" 'any(.[]; .event == "workspace" and .restored == true and .gitSha == $sha and .committedPackages.nanoid == "5.1.6")' "$out/committed.jsonl" >/dev/null
curl --fail --silent --show-error --dump-header "$out/preview.headers" "$url" --output "$out/preview.html"
jq -r '.keys[]' <<< "$published" | while IFS= read -r key; do
  awsx s3api head-object --bucket "$bucket" --key "$key" | jq -c --arg key "$key" '{key:$key, bytes:.ContentLength, type:.ContentType, encryption:.ServerSideEncryption}'
done | tee "$out/objects.jsonl"
awsx s3api get-bucket-policy-status --bucket "$bucket" | tee "$out/bucket-policy-status.json" | jq -e '.PolicyStatus.IsPublic == false' >/dev/null
origin_status=$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' "https://$bucket.s3.$region.amazonaws.com/${prefix}index.html")
printf '%s\n' "$origin_status" > "$out/direct-s3-status.txt"
[[ $origin_status == 403 ]]
printf 'CloudFront: %s\nGit SHA: %s\nEvidence: %s\n' "$url" "$sha" "$out"
