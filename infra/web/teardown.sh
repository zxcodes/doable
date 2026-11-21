#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 || $1 != --yes ]]; then
  echo 'Usage: infra/web/teardown.sh --yes' >&2
  exit 2
fi

web_dir=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=infra/web/target.sh
source "$web_dir/target.sh"
verify_account

allow_aws_error ResourceNotFoundException lambda delete-function-url-config --function-name "$function_name"
allow_aws_error ResourceNotFoundException lambda delete-function --function-name "$function_name"
allow_aws_error NoSuchEntity iam delete-role-policy --role-name "$function_name" --policy-name "$log_policy"
allow_aws_error NoSuchEntity iam delete-role-policy --role-name "$function_name" --policy-name doable-web-spike
allow_aws_error NoSuchEntity iam delete-role --role-name "$function_name"
allow_aws_error ResourceNotFoundException logs delete-log-group --log-group-name "$log_group"
