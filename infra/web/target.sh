# Sourced by the web scripts. Only manage Doable resources in the workshop account.
account=280545917044
region=us-west-2
function_name=doable-web
log_group=doable-web
log_policy=doable-web-logs
profile=${AWS_PROFILE:-aws-hackathon}

aws_web() {
  AWS_PAGER='' aws --profile "$profile" --region "$region" "$@"
}

verify_account() {
  local actual
  actual=$(aws_web sts get-caller-identity --query Account --output text)
  if [[ $actual != "$account" ]]; then
    echo "Expected AWS account $account, got $actual; no changes made." >&2
    exit 1
  fi
}

# Ignore only the named AWS error; do not treat auth or network errors as success.
allow_aws_error() {
  local expected=$1 result status
  shift
  if result=$(aws_web "$@" 2>&1); then
    printf '%s' "$result"
  else
    status=$?
    if [[ $result != *"($expected)"* ]]; then
      printf '%s\n' "$result" >&2
      return "$status"
    fi
  fi
}
