import {
  BedrockAgentCoreClient,
  InvokeAgentRuntimeCommand,
} from "@aws-sdk/client-bedrock-agentcore";

const client = new BedrockAgentCoreClient({
  region: process.env.AWS_REGION ?? "us-west-2",
  maxAttempts: 1,
});

export async function invokeRuntime(arn: string, sessionId: string, payload: string) {
  const result = await client.send(
    new InvokeAgentRuntimeCommand({
      agentRuntimeArn: arn,
      qualifier: "DEFAULT",
      runtimeSessionId: sessionId,
      contentType: "application/json",
      accept: "text/event-stream",
      payload: new TextEncoder().encode(payload),
    }),
  );

  if (
    result.statusCode !== 200 ||
    !result.contentType?.startsWith("text/event-stream") ||
    !result.response
  ) {
    result.response
      ?.transformToWebStream()
      .cancel()
      .catch(() => {});
    throw new Error("AgentCore did not return an event stream");
  }

  return result.response.transformToWebStream();
}
