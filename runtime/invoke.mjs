import { performance } from "node:perf_hooks";
import { createInterface } from "node:readline";
import { json } from "node:stream/consumers";

import {
  BedrockAgentCoreClient,
  InvokeAgentRuntimeCommand,
} from "@aws-sdk/client-bedrock-agentcore";

const [arn, session, mode, prompt] = process.argv.slice(2);
if (!arn || !session || !["probe", "edit"].includes(mode) || (mode === "edit" && !prompt)) {
  throw new Error("Usage: node invoke.mjs RUNTIME_ARN SESSION_ID probe|edit [PROMPT]");
}
const credentials = process.env.DOABLE_PROOF_CREDENTIALS_STDIN ? await json(process.stdin) : null;
const client = new BedrockAgentCoreClient({
  region: "us-west-2",
  ...(credentials
    ? {
        credentials: {
          accessKeyId: credentials.AccessKeyId,
          secretAccessKey: credentials.SecretAccessKey,
          sessionToken: credentials.SessionToken,
        },
      }
    : { profile: "aws-hackathon" }),
  maxAttempts: 1,
});
const start = performance.now();
const input = { agentRuntimeArn: arn, runtimeSessionId: session, qualifier: "DEFAULT" };
const log = (event, data) => {
  const clientMs = Math.round(performance.now() - start);
  console.log(JSON.stringify({ event, clientMs, ...data }));
  const detail =
    event === "claude"
      ? `${data.frame.type}/${data.frame.subtype || data.frame.event?.type || ""}`
      : "";
  console.error(`+${clientMs}ms ${event} ${detail}`);
};
{
  const reply = await client.send(
    new InvokeAgentRuntimeCommand({
      ...input,
      contentType: "application/json",
      accept: "text/event-stream",
      payload: Buffer.from(JSON.stringify(mode === "edit" ? { prompt } : {})),
    }),
  );
  log("response", {
    status: reply.statusCode,
    contentType: reply.contentType,
    requestId: reply.$metadata.requestId,
    session: reply.runtimeSessionId,
  });
  let event;
  let complete = false;
  for await (const line of createInterface({ input: reply.response, crlfDelay: Infinity })) {
    if (line.startsWith("event: ")) event = line.slice(7);
    if (line.startsWith("data: ")) {
      log(event, JSON.parse(line.slice(6)));
      if (event === (mode === "edit" ? "published" : "workspace")) complete = true;
      if (event === "failed") complete = false;
    }
  }
  log("end", { complete });
  if (!complete) process.exitCode = 1;
}
