import { z } from "zod";

import { findFargateSandbox } from "./sandbox-fargate.server";
import { resolveProjectSandbox } from "./sandbox.server";

const sandboxStatus = z.object({
  status: z.enum(["not-started", "working", "ready", "stopped", "failed", "limited"]),
  limit: z.object({ until: z.iso.datetime(), resumeAtReset: z.literal(false) }).nullish(),
  repository: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/u)
    .nullable(),
  head: z
    .string()
    .regex(/^[a-f0-9]{40}$/u)
    .nullable(),
});

export async function readSandboxStatus(projectId: string) {
  try {
    const sandbox =
      process.env.DOABLE_SANDBOX_DRIVER === "fargate"
        ? await findFargateSandbox(projectId)
        : await resolveProjectSandbox(projectId);
    if (!sandbox) return null;
    const { runtime, authority } = sandbox;
    const response = await fetch(new URL("/status", runtime), {
      headers: { authorization: `Bearer ${authority}` },
      signal: AbortSignal.timeout(2500),
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    return sandboxStatus.parse(await response.json());
  } catch {
    return null;
  }
}
