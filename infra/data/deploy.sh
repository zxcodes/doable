#!/usr/bin/env bash
set -euo pipefail

export AWS_PAGER=''
aws_data=(aws --profile aws-hackathon --region us-west-2)
account=$("${aws_data[@]}" sts get-caller-identity --query Account --output text)
if [[ $account != 280545917044 ]]; then
  echo "Expected AWS account 280545917044, got $account; no changes made." >&2
  exit 1
fi

template="$(dirname "$0")/tables.yaml"
"${aws_data[@]}" cloudformation validate-template --template-body "file://$template" >/dev/null
"${aws_data[@]}" cloudformation deploy --stack-name doable-data \
  --template-file "$template" --no-fail-on-empty-changeset >&2
"${aws_data[@]}" cloudformation describe-stacks --stack-name doable-data \
  --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output table
