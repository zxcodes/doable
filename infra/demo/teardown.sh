#!/usr/bin/env bash
set -euo pipefail
aws_demo=(aws --profile aws-hackathon --region us-west-2 --no-cli-pager)
[[ ${1:-} == --approved && $("${aws_demo[@]}" sts get-caller-identity --query Account --output text) == 280545917044 ]]

# Remove only the active compute and edge stacks. DNS, ACM, repositories,
# Secrets Manager, DynamoDB and EFS are intentionally retained.
"${aws_demo[@]}" cloudformation delete-stack --stack-name doable-demo-service
"${aws_demo[@]}" cloudformation wait stack-delete-complete --stack-name doable-demo-service
threads=$("${aws_demo[@]}" ecs list-tasks --cluster doable-demo --query 'taskArns' --output text)
if [[ -n $threads ]]; then
  echo 'Stop Doable thread tasks before removing the foundation.' >&2
  exit 1
fi
"${aws_demo[@]}" cloudformation delete-stack --stack-name doable-demo
"${aws_demo[@]}" cloudformation wait stack-delete-complete --stack-name doable-demo
