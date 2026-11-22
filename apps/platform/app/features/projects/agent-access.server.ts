import "@tanstack/react-start/server-only";
import { readClaudeAccess } from "./claude-connection.server";
import { CodexReconnectError } from "./codex-connection.server";
import { cachedProjectSandbox } from "./sandbox.server";
import { listRunningSandboxes } from "./status.server";
import { listProjects } from "./store.server";

/**
 * Hands agent access to a sandbox's memory, retrying a few times: a held prompt is dropped after
 * ten minutes without access, and a transient failure (a refresh 5xx, a slow sandbox) should not
 * leave a thread on the wrong token.
 */
export async function supplyAgentAccess(
  read: () => Promise<object | null>,
  path: "/codex-auth" | "/claude-auth",
  runtime: URL,
  headers: Record<string, string>,
) {
  for (const delay of [0, 2000, 8000, 30_000]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      const access = await read();
      if (!access) return;
      const response = await fetch(new URL(path, runtime), {
        method: "POST",
        headers,
        body: JSON.stringify(access),
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      await response.body?.cancel();
      if (response.ok) return;
    } catch (error) {
      // A revoked sign-in will not pass on retry; the owner reconnects in Connections.
      if (error instanceof CodexReconnectError) return;
    }
  }
}

/**
 * After Remove or a new paste, tells the owner's running Claude sandboxes at once, so a queued
 * prompt never runs on the old token. Best effort, and it never starts a sandbox: on Fargate it
 * reaches every running one (one ECS listing); locally, the ones this web used in the last ten
 * seconds. The others learn it when their event stream next opens.
 */
export async function pushClaudeAccess(ownerId: string) {
  const projects = (await listProjects(ownerId)).filter((project) => project.agent === "claude");
  if (!projects.length) return;
  const running = await listRunningSandboxes();
  await Promise.all(
    projects.map((project) => {
      const sandbox =
        cachedProjectSandbox(project.id) ??
        (running instanceof Map ? (running.get(project.id) ?? null) : null);
      if (!sandbox) return Promise.resolve();
      return supplyAgentAccess(() => readClaudeAccess(ownerId), "/claude-auth", sandbox.runtime, {
        authorization: `Bearer ${sandbox.authority}`,
        "content-type": "application/json",
      });
    }),
  );
}
