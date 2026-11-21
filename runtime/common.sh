#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
profile=aws-hackathon
region=us-west-2
awsx() { aws --no-cli-pager --profile "$profile" --region "$region" "$@"; }
cf() { awsx --region us-east-1 cloudfront "$@"; }
account=$(awsx sts get-caller-identity --query Account --output text)
expected=280545917044
[[ $account == "$expected" ]] || { echo "Expected AWS account $expected, got $account" >&2; exit 1; }
name=doable-runtime
runtime_name=doable_runtime
bucket=$name-$account-$region
repo=$account.dkr.ecr.$region.amazonaws.com/$name
model=us.anthropic.claude-sonnet-4-5-20250929-v1:0
state="../.amp/in/runtime/deployment/$account"
mkdir -p "$state"
