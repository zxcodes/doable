#!/usr/bin/env bash
set -euo pipefail
set +x
cd "$(dirname "$0")/../.."
aws_demo=(aws --profile aws-hackathon --region us-west-2 --no-cli-pager)
account=$("${aws_demo[@]}" sts get-caller-identity --query Account --output text)
[[ $account == 280545917044 ]]
: "${DOABLE_CERTIFICATE_ARN:?Supply the issued us-east-1 certificate ARN}"
release=$(git rev-parse --verify HEAD)
if [[ -n $(git status --porcelain) ]]; then echo 'Deploy from a clean checkout.' >&2; exit 1; fi
vpc=$("${aws_demo[@]}" ec2 describe-vpcs --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId' --output text)
read -r subnet_a subnet_b <<< "$("${aws_demo[@]}" ec2 describe-subnets --filters "Name=vpc-id,Values=$vpc" Name=default-for-az,Values=true --query 'sort_by(Subnets,&AvailabilityZone)[0:2].SubnetId' --output text)"
prefix=$("${aws_demo[@]}" ec2 describe-managed-prefix-lists --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing --query 'PrefixLists[0].PrefixListId' --output text)
"${aws_demo[@]}" cloudformation deploy --stack-name doable-demo --template-file infra/demo/foundation.yaml \
  --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset \
  --parameter-overrides "Vpc=$vpc" "SubnetA=$subnet_a" "SubnetB=$subnet_b" "CloudFrontPrefixList=$prefix"

registry=$account.dkr.ecr.us-west-2.amazonaws.com
for repo in doable-chat doable-web; do
  "${aws_demo[@]}" ecr describe-repositories --repository-names "$repo" >/dev/null 2>&1 || \
    "${aws_demo[@]}" ecr create-repository --repository-name "$repo" --image-scanning-configuration scanOnPush=true >/dev/null
done
web_secret=$("${aws_demo[@]}" secretsmanager describe-secret --secret-id doable/web --query ARN --output text)
claude_secret=$("${aws_demo[@]}" secretsmanager describe-secret --secret-id doable/claude --query ARN --output text)
reviewer_claude_secret=$("${aws_demo[@]}" secretsmanager describe-secret --secret-id doable/claude-reviewer --query ARN --output text)
mkdir -p .amp/in
docker_config=$(mktemp -d "$PWD/.amp/in/doable-docker.XXXXXX")
trap 'rm -rf "$docker_config"' EXIT
docker_host=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
registry_docker=(env -u DOCKER_CONTEXT docker --config "$docker_config" --host "$docker_host")
"${aws_demo[@]}" ecr get-login-password | "${registry_docker[@]}" login --username AWS --password-stdin "$registry"
thread_tag=$registry/doable-chat:$release
web_tag=$registry/doable-web:$release
docker build --platform linux/arm64 -f runtime/Dockerfile.chat -t "$thread_tag" runtime
docker build --platform linux/arm64 --build-arg "CHAT_IMAGE=$thread_tag" -f infra/demo/web.Dockerfile -t "$web_tag" .
"${registry_docker[@]}" push "$thread_tag"
"${registry_docker[@]}" push "$web_tag"
thread_image=$registry/doable-chat@$("${aws_demo[@]}" ecr describe-images --repository-name doable-chat --image-ids "imageTag=$release" --query 'imageDetails[0].imageDigest' --output text)
web_image=$registry/doable-web@$("${aws_demo[@]}" ecr describe-images --repository-name doable-web --image-ids "imageTag=$release" --query 'imageDetails[0].imageDigest' --output text)

parameters=()
while IFS=$'\t' read -r key value; do parameters+=("$key=$value"); done < <(
  "${aws_demo[@]}" cloudformation describe-stacks --stack-name doable-demo \
    --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output text
)
"${aws_demo[@]}" cloudformation deploy --stack-name doable-demo-service --template-file infra/demo/service.yaml \
  --no-fail-on-empty-changeset --parameter-overrides "${parameters[@]}" \
  "SubnetA=$subnet_a" "SubnetB=$subnet_b" "WebImage=$web_image" "ThreadImage=$thread_image" \
  "WebSecret=$web_secret" "ClaudeSecret=$claude_secret" "ReviewerClaudeSecret=$reviewer_claude_secret" "Certificate=$DOABLE_CERTIFICATE_ARN"

while IFS=$'\t' read -r key domain; do
  case $key in AppDomain) name=doable.farmaan.dev ;; PreviewDomain) name='*.preview.doable.farmaan.dev' ;; *) exit 1 ;; esac
  records=$(cf dns records list -z farmaan.dev --name "$name")
  if jq -e --arg target "$domain" 'length == 1 and .[0].type == "CNAME" and .[0].content == $target and .[0].proxied == false' <<< "$records" >/dev/null; then continue; fi
  if ! jq -e 'type == "array" and length == 0' <<< "$records" >/dev/null; then
    echo "Refusing to overwrite an existing DNS record for $name" >&2; exit 1
  fi
  cf dns records create -z farmaan.dev --body "$(jq -nc --arg name "$name" --arg target "$domain" '{type:"CNAME",name:$name,content:$target,proxied:false,ttl:60}')" >/dev/null
done < <("${aws_demo[@]}" cloudformation describe-stacks --stack-name doable-demo-service \
  --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output text)
