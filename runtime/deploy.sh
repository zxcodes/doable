#!/usr/bin/env bash
if [[ ${DOABLE_APPROVED_DEPLOY:-} != yes ]]; then
  echo 'Deployment requires explicit owner approval. Subscription provisioning on AgentCore is not ready.' >&2
  exit 1
fi
source "$(dirname -- "$0")/common.sh"

if [[ -s $state/runtime.json && ${UPDATE_DOABLE_RUNTIME:-} != yes ]]; then
  echo 'Using existing runtime. Set UPDATE_DOABLE_RUNTIME=yes to deploy a new version (resets sessions).' >&2
  exit 0
fi

if [[ ! -s $state/repo.json ]]; then
  awsx ecr create-repository --repository-name "$name" --image-scanning-configuration scanOnPush=true --image-tag-mutability IMMUTABLE \
    --tags Key=Project,Value="$name" | tee "$state/repo.json"
fi
if [[ ! -s $state/bucket.json ]]; then
  awsx s3api create-bucket --bucket "$bucket" --create-bucket-configuration LocationConstraint="$region" | tee "$state/bucket.json"
fi
if [[ ! -s $state/export-bucket.json ]]; then
  awsx s3api create-bucket --bucket "$export_bucket" --create-bucket-configuration LocationConstraint="$region" | tee "$state/export-bucket.json"
fi
awsx s3api put-public-access-block --bucket "$export_bucket" \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
jq -n --arg bucket "arn:aws:s3:::$export_bucket" \
  '{Version:"2012-10-17",Statement:[
    {Sid:"DenyPlaintextTransport",Effect:"Deny",Principal:"*",Action:"s3:*",Resource:[$bucket,($bucket+"/*")],Condition:{Bool:{"aws:SecureTransport":"false"}}},
    {Sid:"DenyUnconditionalWrite",Effect:"Deny",Principal:"*",Action:"s3:PutObject",Resource:($bucket+"/commits/*"),Condition:{StringNotEquals:{"s3:if-none-match":"*"}}}
  ]}' > "$state/export-bucket-policy.json"
awsx s3api put-bucket-policy --bucket "$export_bucket" --policy "file://$state/export-bucket-policy.json"
awsx s3api put-public-access-block --bucket "$bucket" \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
awsx s3api put-bucket-tagging --bucket "$bucket" --tagging "TagSet=[{Key=Project,Value=$name}]"
if [[ ! -s $state/oac.json ]]; then
  cf create-origin-access-control --origin-access-control-config \
    "Name=$name,SigningProtocol=sigv4,SigningBehavior=always,OriginAccessControlOriginType=s3" | tee "$state/oac.json"
fi
if [[ ! -s $state/distribution.json ]]; then
  jq -n --arg name "$name" --arg host "$bucket.s3.$region.amazonaws.com" --arg oac "$(jq -er .OriginAccessControl.Id "$state/oac.json")" \
    '{DistributionConfig:{CallerReference:$name,Comment:$name,Enabled:true,Origins:{Quantity:1,Items:[{Id:"preview",DomainName:$host,S3OriginConfig:{OriginAccessIdentity:""},OriginAccessControlId:$oac}]},DefaultCacheBehavior:{TargetOriginId:"preview",ViewerProtocolPolicy:"redirect-to-https",CachePolicyId:"4135ea2d-6df8-44a3-9df3-4b5a84be39ad",Compress:true},PriceClass:"PriceClass_100"},Tags:{Items:[{Key:"Project",Value:$name}]}}' > "$state/distribution-input.json"
  cf create-distribution-with-tags --distribution-config-with-tags "file://$state/distribution-input.json" | tee "$state/distribution.json"
fi
dist_arn=$(jq -er .Distribution.ARN "$state/distribution.json")
domain=$(jq -er .Distribution.DomainName "$state/distribution.json")
jq -n --arg arn "$dist_arn" --arg bucket "$bucket" \
  '{Version:"2012-10-17",Statement:[{Effect:"Allow",Principal:{Service:"cloudfront.amazonaws.com"},Action:"s3:GetObject",Resource:("arn:aws:s3:::"+$bucket+"/previews/*"),Condition:{StringEquals:{"AWS:SourceArn":$arn}}}]}' > "$state/bucket-policy.json"
awsx s3api put-bucket-policy --bucket "$bucket" --policy "file://$state/bucket-policy.json"

core="arn:aws:bedrock-agentcore:$region:$account"
jq -n --arg account "$account" --arg source "$core:*" \
  '{Version:"2012-10-17",Statement:[{Effect:"Allow",Principal:{Service:"bedrock-agentcore.amazonaws.com"},Action:"sts:AssumeRole",Condition:{StringEquals:{"aws:SourceAccount":$account},ArnLike:{"aws:SourceArn":$source}}}]}' > "$state/trust.json"
if [[ ! -s $state/role.json ]]; then
  awsx iam create-role --role-name "$name" --assume-role-policy-document "file://$state/trust.json" \
    --tags Key=Project,Value="$name" | tee "$state/role.json"
fi
role=$(jq -er .Role.Arn "$state/role.json")
jq -n --arg ecr "arn:aws:ecr:$region:$account:repository/$name" \
  --arg core "$core:workload-identity-directory/default" --arg runtime "$runtime_name" \
  --arg logs "arn:aws:logs:$region:$account:log-group:" --arg previews "arn:aws:s3:::$bucket/previews/*" \
  --arg exports "arn:aws:s3:::$export_bucket/commits/*" \
  '{Version:"2012-10-17",Statement:[
    {Effect:"Allow",Action:["ecr:BatchGetImage","ecr:GetDownloadUrlForLayer"],Resource:$ecr},
    {Effect:"Allow",Action:"ecr:GetAuthorizationToken",Resource:"*"},
    {Effect:"Allow",Action:["logs:CreateLogGroup","logs:DescribeLogStreams","logs:CreateLogStream","logs:PutLogEvents"],Resource:($logs+"/aws/bedrock-agentcore/runtimes/"+$runtime+"-*")},
    {Effect:"Allow",Action:"logs:DescribeLogGroups",Resource:($logs+"*")},
    {Effect:"Allow",Action:"bedrock-agentcore:GetWorkloadAccessToken",Resource:[$core,($core+"/workload-identity/"+$runtime+"-*")]},
    {Effect:"Allow",Action:"s3:PutObject",Resource:[$previews,$exports]}
  ]}' > "$state/permissions.json"
awsx iam put-role-policy --role-name "$name" --policy-name "$name" --policy-document "file://$state/permissions.json"

docker buildx build --platform linux/arm64 --load -t "$name:local" .
[[ $(docker image inspect "$name:local" --format '{{.Os}}/{{.Architecture}}') == linux/arm64 ]]
tag=$(docker image inspect "$name:local" --format '{{.Id}}' | cut -d: -f2)
if ! awsx ecr describe-images --repository-name "$name" --image-ids "imageTag=$tag" >/dev/null 2>&1; then
  # Keep registry credentials out of the shared Docker config and keychain.
  registry=${repo%/*}
  docker_host=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
  docker_config=$(mktemp -d "${state}/docker.XXXXXX")
  trap 'rm -rf -- "$docker_config"' EXIT
  token=$(awsx ecr get-authorization-token --query 'authorizationData[0].authorizationToken' --output text)
  (umask 077; printf '{"auths":{"%s":{"auth":"%s"}}}\n' "$registry" "$token" > "$docker_config/config.json")
  unset token
  docker tag "$name:local" "$repo:$tag"
  docker --host "$docker_host" --config "$docker_config" push "$repo:$tag"
  rm -rf -- "$docker_config"
  trap - EXIT
fi
digest=$(awsx ecr describe-images --repository-name "$name" --image-ids "imageTag=$tag" --query 'imageDetails[0].imageDigest' --output text)
runtime_env="PREVIEW_BUCKET=$bucket,PREVIEW_DOMAIN=$domain,EXPORT_BUCKET=$export_bucket"
if [[ ${DOABLE_TRUSTED_OPERATOR_EDITS:-} == yes ]]; then
  echo 'Enabling edits for trusted operators ONLY; generated code is not isolated from runtime credentials.' >&2
  runtime_env+=",DOABLE_TRUSTED_OPERATOR_EDITS=yes"
fi
args=(--agent-runtime-artifact "{\"containerConfiguration\":{\"containerUri\":\"$repo@$digest\"}}"
  --role-arn "$role" --network-configuration networkMode=PUBLIC --protocol-configuration serverProtocol=HTTP
  --filesystem-configurations '[{"sessionStorage":{"mountPath":"/mnt/workspace"}}]'
  --environment-variables "$runtime_env")
if [[ ! -s $state/runtime.json ]]; then
  awsx bedrock-agentcore-control create-agent-runtime --agent-runtime-name "$runtime_name" \
    --tags Project="$name" "${args[@]}" | tee "$state/runtime.json"
  version=$(jq -er .agentRuntimeVersion "$state/runtime.json")
else
  awsx bedrock-agentcore-control update-agent-runtime --agent-runtime-id "$(jq -er .agentRuntimeId "$state/runtime.json")" \
    "${args[@]}" | tee "$state/update.json"
  version=$(jq -er .agentRuntimeVersion "$state/update.json")
fi
id=$(jq -er .agentRuntimeId "$state/runtime.json")
for ((i=0;i<60;i++)); do
  awsx bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$id" > "$state/runtime-current.json"
  status=$(jq -er .status "$state/runtime-current.json")
  echo "Runtime $id: $status"
  case "$status" in READY) break;; *FAILED*) cat "$state/runtime-current.json"; exit 1;; esac
  sleep 5
done
[[ $status == READY ]]
for ((i=0;i<60;i++)); do
  awsx bedrock-agentcore-control get-agent-runtime-endpoint --agent-runtime-id "$id" --endpoint-name DEFAULT > "$state/endpoint.json"
  status=$(jq -er .status "$state/endpoint.json")
  live_version=$(jq -r .liveVersion "$state/endpoint.json")
  [[ $status != *FAILED* ]] || { cat "$state/endpoint.json"; exit 1; }
  [[ $status != READY || $live_version != "$version" ]] || break
  sleep 5
done
[[ $status == READY && $live_version == "$version" ]]
cat "$state/endpoint.json"
cf wait distribution-deployed --id "$(jq -er .Distribution.Id "$state/distribution.json")"
