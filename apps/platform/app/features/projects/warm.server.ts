import { SandboxCapacityError } from "./sandbox-fargate.server";
import { resolveProjectSandbox } from "./sandbox.server";

/**
 * Speculative start, after Doable's speculative boot: opening the new-thread page reserves
 * one project id per owner and starts its sandbox, and the first send claims it. Reservations
 * live in this web process only; an unclaimed sandbox has an empty journal and exits on its own
 * after the runtime's unclaimed idle (10 minutes), so a reservation never outlives it.
 */
const reservationMs = 5 * 60_000;
const reservations = new Map<string, { id: string; until: number }>();

/** Reuse the owner's live reservation so reloading the page never holds a second sandbox. */
export function reserveWarmProject(ownerId: string) {
  const current = reservations.get(ownerId);
  if (current && current.until > Date.now()) return { id: current.id, started: false };
  const id = crypto.randomUUID();
  reservations.set(ownerId, { id, until: Date.now() + reservationMs });
  return { id, started: true };
}

/** A warm start never retires another sandbox: at the thread cap it gives up silently. */
export async function startWarmProject(ownerId: string, id: string) {
  try {
    await resolveProjectSandbox(id, true);
  } catch (error) {
    // At the thread cap, or a failed start: release it so the send starts cold.
    if (reservations.get(ownerId)?.id === id) reservations.delete(ownerId);
    if (!(error instanceof SandboxCapacityError)) throw error;
  }
}

/** The warm id when this owner reserved it and it has not expired; it can be claimed once. */
export function claimWarmProject(ownerId: string, warmId: string | undefined) {
  const current = reservations.get(ownerId);
  if (!warmId || !current || current.id !== warmId) return null;
  reservations.delete(ownerId);
  return current.until > Date.now() ? current.id : null;
}
