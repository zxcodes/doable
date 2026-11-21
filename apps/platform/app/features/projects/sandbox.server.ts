import { z } from "zod";

import { startDockerSandbox } from "./sandbox-docker.server";
import {
  findFargateSandbox,
  SandboxCapacityError,
  sandboxBusyMessage,
  startFargateSandbox,
} from "./sandbox-fargate.server";

export type Sandbox = { runtime: URL; authority: string; previewOrigin: string };

/**
 * Where a starting sandbox is, as its driver last observed it: `reserving` before the task or
 * container exists (Fargate `PROVISIONING`), `loading` while the image pulls and the container
 * starts (Fargate `PENDING`/`ACTIVATING`), `starting` once it runs and `/ping` has not answered.
 */
const sandboxPhases = ["reserving", "loading", "starting"] as const;
export type SandboxPhase = (typeof sandboxPhases)[number];

const pending = new Map<string, { start: Promise<Sandbox>; speculative: boolean }>();
// Starts that found every slot busy, until the next readiness probe reports it once.
const busy = new Map<string, number>();
const busyMs = 60_000;
// Recorded by the start itself, so reading a phase never calls ECS or Docker.
const phases = new Map<string, SandboxPhase>();

function advancePhase(projectId: string, phase: SandboxPhase) {
  const current = phases.get(projectId);
  if (!current || sandboxPhases.indexOf(phase) > sandboxPhases.indexOf(current))
    phases.set(projectId, phase);
}
// A resolved endpoint answers repeated relays and polls without new ECS or Docker calls.
const resolved = new Map<string, { sandbox: Sandbox; until: number }>();
const resolvedMs = 10_000;

/** Call when a relay to this sandbox failed, so the next lookup resolves it again. */
export function forgetProjectSandbox(projectId: string) {
  resolved.delete(projectId);
}

/** A sandbox resolved in the last few seconds, without starting or looking one up. */
export function cachedProjectSandbox(projectId: string): Sandbox | null {
  const entry = resolved.get(projectId);
  if (entry && entry.until > Date.now()) return entry.sandbox;
  resolved.delete(projectId);
  return null;
}

/** Record an endpoint found by a read-only lookup. */
export function rememberProjectSandbox(projectId: string, sandbox: Sandbox) {
  resolved.set(projectId, { sandbox, until: Date.now() + resolvedMs });
}

async function ready(sandbox: Sandbox, budgetMs: number) {
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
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
  throw new Error(`Sandbox runtime did not answer /ping within ${budgetMs}ms`);
}

export function sandboxStarting(projectId: string) {
  return pending.has(projectId);
}

/** The phase of a start in progress, or null when none is; never starts or looks one up. */
export function sandboxPhase(projectId: string): SandboxPhase | null {
  return pending.has(projectId) ? (phases.get(projectId) ?? "reserving") : null;
}

/**
 * Whether this project's last start found every sandbox busy. A start that outlived the probe's
 * wait failed after it answered 202, so the next probe reports it; reading clears it, and the
 * probe after that starts again.
 */
export function takeSandboxBusy(projectId: string) {
  const at = busy.get(projectId);
  busy.delete(projectId);
  return at !== undefined && Date.now() - at < busyMs;
}

/**
 * The chat relay's answer when every sandbox is busy with another app's turn. The header
 * marks it for HEAD probes, which carry no body.
 */
export function sandboxBusyResponse() {
  return Response.json(
    { error: sandboxBusyMessage },
    {
      status: 503,
      headers: { "cache-control": "no-store", "x-doable-sandbox": "busy" },
    },
  );
}

/** The chat HEAD probe: 204 once the sandbox answers, else 202 naming the start's phase. */
export function readinessResponse(status: 204 | 202, phase: SandboxPhase | null) {
  const headers = new Headers({ "cache-control": "no-store" });
  if (status === 202 && phase) headers.set("x-doable-phase", phase);
  return new Response(null, { status, headers });
}

/**
 * Call only for an owner-authorized project, or for a new server-generated UUID. On Fargate a
 * full cap retires the best idle sandbox first; a `speculative` (warm) start never does, and
 * fails with a SandboxCapacityError instead.
 */
export function resolveProjectSandbox(projectId: string, speculative = false): Promise<Sandbox> {
  if (!z.uuid().safeParse(projectId).success) throw new Error("Invalid sandbox ID");
  const cached = cachedProjectSandbox(projectId);
  if (cached) return Promise.resolve(cached);
  const existing = pending.get(projectId);
  // A warm start that found the cap full gives way to the owner's own start, which makes room.
  if (existing && !speculative && existing.speculative)
    return existing.start.catch((error) => {
      if (error instanceof SandboxCapacityError && !error.busy)
        return resolveProjectSandbox(projectId);
      throw error;
    });
  if (existing) return existing.start;
  const mode = process.env.DOABLE_SANDBOX_DRIVER ?? "docker";
  if (mode !== "docker" && mode !== "fargate") throw new Error("Invalid sandbox driver");
  phases.set(projectId, "reserving");
  busy.delete(projectId);
  const onPhase = (phase: SandboxPhase) => advancePhase(projectId, phase);
  const started =
    mode === "fargate"
      ? startFargateSandbox(projectId, onPhase, {
          makeRoom: !speculative,
          onRetire: forgetProjectSandbox,
        })
      : startDockerSandbox(projectId);
  const result = started
    .then((sandbox) => {
      advancePhase(projectId, "starting");
      return ready(sandbox, mode === "fargate" ? 180_000 : 15_000);
    })
    .then((sandbox) => {
      rememberProjectSandbox(projectId, sandbox);
      return sandbox;
    })
    .catch((error) => {
      if (error instanceof SandboxCapacityError && error.busy) busy.set(projectId, Date.now());
      throw error;
    })
    .finally(() => {
      pending.delete(projectId);
      phases.delete(projectId);
    });
  pending.set(projectId, { start: result, speculative });
  return result;
}

/**
 * Asks a running sandbox to exit through the private `POST /retire`, so an archived race side
 * frees its slot at once. Best effort and read-only otherwise: it never starts a sandbox, and the
 * runtime refuses while a turn, a queued prompt or a request is in flight (it then idles out).
 */
export async function retireProjectSandbox(projectId: string) {
  if (!z.uuid().safeParse(projectId).success) throw new Error("Invalid sandbox ID");
  const sandbox =
    cachedProjectSandbox(projectId) ??
    (process.env.DOABLE_SANDBOX_DRIVER === "fargate" ? await findFargateSandbox(projectId) : null);
  if (!sandbox) return false;
  const response = await fetch(new URL("/retire", sandbox.runtime), {
    method: "POST",
    headers: { authorization: `Bearer ${sandbox.authority}` },
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  }).catch(() => null);
  await response?.body?.cancel();
  if (response?.status !== 202) return false;
  forgetProjectSandbox(projectId);
  return true;
}
