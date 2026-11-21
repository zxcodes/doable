import {
  BedrockAgentCoreClient,
  InvokeAgentRuntimeCommand,
} from "@aws-sdk/client-bedrock-agentcore";

const client = new BedrockAgentCoreClient({
  region: process.env.AWS_REGION ?? "us-west-2",
  maxAttempts: 1,
});

export function projectRuntime(sessionId: string) {
  const { DOABLE_LOCAL_RUNTIME_URL: local, DOABLE_LOCAL_SESSION_ID: localSession } = process.env;
  if (local !== undefined || localSession !== undefined) {
    if (
      !local ||
      localSession !== sessionId ||
      !/^http:\/\/127\.0\.0\.1:\d{1,5}\/invocations$/.test(local)
    ) {
      return null;
    }
    const endpoint = URL.parse(local);
    if (!endpoint || endpoint.port === "0") return null;
    return async (payload: string) => {
      const response = await fetch(endpoint, {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
          "X-Amzn-Bedrock-AgentCore-Runtime-Session-Id": sessionId,
        },
        body: payload,
      });
      if (
        response.status !== 200 ||
        !response.headers.get("content-type")?.startsWith("text/event-stream") ||
        !response.body
      ) {
        await response.body?.cancel();
        throw new Error("Local runtime did not return an event stream");
      }
      return response.body;
    };
  }
  const arn = process.env.DOABLE_RUNTIME_ARN;
  return arn ? (payload: string) => invokeRuntime(arn, sessionId, payload) : null;
}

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
