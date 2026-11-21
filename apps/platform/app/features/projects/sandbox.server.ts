import { z } from "zod";

import { startDockerSandbox } from "./sandbox-docker.server";
import { startFargateSandbox } from "./sandbox-fargate.server";

export type Sandbox = { runtime: URL; authority: string; previewOrigin: string };

const pending = new Map<string, Promise<Sandbox>>();

async function ready(sandbox: Sandbox) {
  for (let attempt = 0; attempt < 30; attempt++) {
    if (
      await fetch(new URL("/ping", sandbox.runtime), { signal: AbortSignal.timeout(500) })
        .then(async (response) => {
          await response.body?.cancel();
          return response.ok;
        })
        .catch(() => false)
    )
      return sandbox;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("The sandbox did not start");
}

/** Call only for an owner-authorized project, or for a new server-generated UUID. */
export function resolveProjectSandbox(projectId: string): Promise<Sandbox> {
  if (!z.uuid().safeParse(projectId).success) throw new Error("Invalid sandbox ID");
  const existing = pending.get(projectId);
  if (existing) return existing;
  const mode = process.env.DOABLE_SANDBOX_DRIVER ?? "docker";
  if (mode !== "docker" && mode !== "fargate") throw new Error("Invalid sandbox driver");
  const start = mode === "fargate" ? startFargateSandbox : startDockerSandbox;
  const result = start(projectId)
    .then(ready)
    .finally(() => pending.delete(projectId));
  pending.set(projectId, result);
  return result;
}
