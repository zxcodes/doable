#!/usr/bin/env bash
set -euo pipefail

web_dir=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$web_dir/../.." && pwd)
# shellcheck source=infra/web/target.sh
source "$web_dir/target.sh"
verify_account

cd "$root"
NITRO_PRESET=aws_lambda bun run build >&2
output=$root/apps/platform/.output
test -f "$output/server/index.mjs"
mkdir -p .amp/in
scratch=$(mktemp -d "$root/.amp/in/doable-web.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
archive=$scratch/web.zip
# Preserve Nitro's server/ and public/ layout. Lambda's handler is server/index.handler.
(cd "$output" && zip -q -r "$archive" server public)

role=$(allow_aws_error NoSuchEntity iam get-role --role-name "$function_name" \
  --query Role.Arn --output text)
if [[ -z $role ]]; then
  role=$(aws_web iam create-role --role-name "$function_name" \
    --assume-role-policy-document "file://$web_dir/trust.json" --query Role.Arn --output text)
fi

allow_aws_error ResourceAlreadyExistsException logs create-log-group --log-group-name "$log_group"
aws_web logs put-retention-policy --log-group-name "$log_group" --retention-in-days 7
aws_web iam put-role-policy --role-name "$function_name" --policy-name "$log_policy" \
  --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":[\"logs:CreateLogStream\",\"logs:PutLogEvents\"],\"Resource\":\"arn:aws:logs:$region:$account:log-group:$log_group:log-stream:*\"}]}"

printf '{"Variables":{}}' > "$scratch/env.json"
if [[ -n ${DOABLE_OPERATOR_KEY_SHA256:-} ]]; then
  [[ $DOABLE_OPERATOR_KEY_SHA256 =~ ^[0-9a-f]{64}$ ]]
  [[ ${DOABLE_SPIKE_SESSION_ID:-} =~ ^[0-9a-f-]{36}$ ]]
  spike="arn:aws:bedrock-agentcore:$region:$account:runtime/lovable_aws_spike-w4Q3wcFGWA"
  jq -n --arg arn "$spike" --arg session "$DOABLE_SPIKE_SESSION_ID" --arg digest "$DOABLE_OPERATOR_KEY_SHA256" \
    '{Variables:{DOABLE_SPIKE_RUNTIME_ARN:$arn,DOABLE_SPIKE_SESSION_ID:$session,DOABLE_OPERATOR_KEY_SHA256:$digest}}' > "$scratch/env.json"
  jq -n --arg arn "$spike" '{Version:"2012-10-17",Statement:[{Effect:"Allow",Action:"bedrock-agentcore:InvokeAgentRuntime",Resource:[$arn,($arn+"/runtime-endpoint/DEFAULT")]}]}' > "$scratch/spike-policy.json"
  aws_web iam put-role-policy --role-name "$function_name" --policy-name doable-web-spike --policy-document "file://$scratch/spike-policy.json"
else
  allow_aws_error NoSuchEntity iam delete-role-policy --role-name "$function_name" --policy-name doable-web-spike
fi
runtime=(--runtime nodejs24.x --handler server/index.handler --role "$role" \
  --timeout 900 --memory-size 256 --logging-config "LogGroup=$log_group" --environment "file://$scratch/env.json")
existing=$(allow_aws_error ResourceNotFoundException lambda get-function-configuration \
  --function-name "$function_name" --query FunctionName --output text)
if [[ -z $existing ]]; then
  # IAM role creation can propagate after get-role and role-exists succeed.
  for attempt in 1 2 3 4 5 6; do
    if result=$(aws_web lambda create-function --function-name "$function_name" "${runtime[@]}" \
      --architectures arm64 --zip-file "fileb://$archive" 2>&1); then
      break
    fi
    if [[ $result != *'The role defined for the function cannot be assumed'* || $attempt == 6 ]]; then
      printf '%s\n' "$result" >&2
      exit 1
    fi
    sleep 2
  done
  aws_web lambda wait function-active-v2 --function-name "$function_name"
else
  aws_web lambda update-function-configuration --function-name "$function_name" "${runtime[@]}" >/dev/null
  aws_web lambda wait function-updated-v2 --function-name "$function_name"
  aws_web lambda update-function-code --function-name "$function_name" \
    --architectures arm64 --zip-file "fileb://$archive" >/dev/null
  aws_web lambda wait function-updated-v2 --function-name "$function_name"
fi

url_options=(--function-name "$function_name" --auth-type NONE --invoke-mode RESPONSE_STREAM \
  --query FunctionUrl --output text)
url=$(allow_aws_error ResourceNotFoundException lambda get-function-url-config \
  --function-name "$function_name" --query FunctionUrl --output text)
if [[ -z $url ]]; then
  url=$(aws_web lambda create-function-url-config "${url_options[@]}")
else
  url=$(aws_web lambda update-function-url-config "${url_options[@]}")
fi

# AWS requires both actions for new public URLs. Do not grant direct Invoke access.
allow_aws_error ResourceConflictException lambda add-permission --function-name "$function_name" \
  --statement-id doable-web-url --action lambda:InvokeFunctionUrl --principal '*' \
  --function-url-auth-type NONE >/dev/null
allow_aws_error ResourceConflictException lambda add-permission --function-name "$function_name" \
  --statement-id doable-web-url-invoke --action lambda:InvokeFunction --principal '*' \
  --invoked-via-function-url >/dev/null

printf 'Homepage URL: %s\nGitHub OAuth callback: %s/api/auth/callback/github\n' "$url" "${url%/}"
