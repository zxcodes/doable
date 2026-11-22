#!/usr/bin/env bash
set -euo pipefail
set +x
umask 077

root=$(cd "$(dirname "$0")/../.." && pwd)
aws_demo=(aws --profile aws-hackathon --region us-west-2 --no-cli-pager)
[[ $("${aws_demo[@]}" sts get-caller-identity --query Account --output text) == 280545917044 ]]
for name in doable/web doable/claude; do
  "${aws_demo[@]}" secretsmanager describe-secret --secret-id "$name" >/dev/null
done

token_file=$root/.amp/in/claude-token
[[ -s $token_file && ! -L $token_file && $(stat -f '%Lp' "$token_file") == 600 ]]
grep -Eq '^sk-ant-oat01-[A-Za-z0-9_-]+$' "$token_file"

echo 'Enter credentials for the separate production GitHub OAuth app.'
IFS= read -rsp 'GitHub client ID: ' id; echo
IFS= read -rsp 'GitHub client secret: ' secret; echo
IFS= read -rp 'Allowed numeric GitHub user ID: ' user_id
[[ -n $id && -n $secret && $user_id =~ ^[1-9][0-9]*$ ]]

payload=$(mktemp "$root/.amp/in/doable-web-secret.XXXXXX")
trap 'rm -f "$payload"' EXIT
{
  printf '%s\n' "$id" "$secret" "$user_id"
  openssl rand -hex 32
  openssl rand -hex 32
  openssl rand -hex 32
  openssl rand -hex 32
} | jq -Rn '[inputs] | {GITHUB_CLIENT_ID:.[0],GITHUB_CLIENT_SECRET:.[1],DOABLE_GITHUB_ALLOWLIST:.[2],BETTER_AUTH_SECRET:.[3],DOABLE_SANDBOX_SECRET:.[4],DOABLE_APP_ORIGIN_KEY:.[5],DOABLE_PREVIEW_ORIGIN_KEY:.[6],OPENROUTER_API_KEY:"",DOABLE_REVIEWERS:"off",DOABLE_REVIEWER_PASSWORD:"",DOABLE_REVIEWERS_UNTIL:""}' > "$payload"
unset id secret
"${aws_demo[@]}" secretsmanager put-secret-value --secret-id doable/web --secret-string "file://$payload" >/dev/null
"${aws_demo[@]}" secretsmanager put-secret-value --secret-id doable/claude --secret-string "file://$token_file" >/dev/null
echo 'Production secret values stored. No values were printed.'
